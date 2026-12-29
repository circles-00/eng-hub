import { expect, test } from 'bun:test';
import type { LiveEvent } from '@eng/contracts';
import { createFakeClock, createFakeWorkspaceContexts } from '@eng/testing';
import type { StoredAgent } from '../ports/records';
import type { Result } from '../result';
import { addMcpConnection, removeMcpConnection, renewAgentToken } from './connections';
import { type Asker, createUserQuestions } from './user-questions';

const hour = 3_600_000;

function setUp() {
  const clock = createFakeClock('2026-01-05T09:00:00.000Z');
  const workspace = createFakeWorkspaceContexts(clock).create('acme');
  const events: LiveEvent[] = [];
  const questions = createUserQuestions({ clock, publish: (_, event) => void events.push(event) });
  const connect = (name: string): Asker => {
    const { connection } = unwrap(addMcpConnection(workspace, clock, name));
    return { connectionId: connection.id, agentId: null, name };
  };
  const wait = (asker: Asker, id: string, ms = 5_000, signal = new AbortController().signal) =>
    questions.wait(workspace, asker, id, { ms, signal });
  return { clock, workspace, events, questions, connect, wait, laptop: connect('Laptop') };
}

function unwrap<Value>(result: Result<Value>): Value {
  if (!result.ok) throw new Error(result.problem.message);
  return result.value;
}

const question = { text: 'Which one?', choices: ['A', 'B'] };

test('a call that waits gets the answer, and the question is no longer open', async () => {
  const { questions, workspace, laptop, wait, events } = setUp();
  const { id } = unwrap(questions.ask(workspace, laptop, question));
  expect(questions.list(workspace)).toMatchObject([{ id, askedBy: 'Laptop', ...question }]);
  const waiting = wait(laptop, id);
  unwrap(questions.answer(workspace, id, 'B, but later'));
  expect(unwrap(await waiting)).toMatchObject({ state: 'answered', answer: 'B, but later' });
  expect(questions.list(workspace)).toEqual([]);
  expect(questions.answer(workspace, id, 'A')).toMatchObject({ problem: { code: 'conflict' } });
  expect(events).toMatchObject([
    { asked: { id }, questions: [{ id }] },
    { asked: null, questions: [{ id, isWaitedFor: true }] },
    { asked: null, questions: [] },
  ]);
  const { entries } = workspace.audit.page({ size: 9 });
  expect(entries.find(({ action }) => action === 'question_answered')?.subject).toBe('Laptop');
  expect(JSON.stringify(entries)).not.toContain('later');
});

test('an answer that comes after the wait is kept, for the one who asked only', async () => {
  const { questions, workspace, laptop, connect, wait } = setUp();
  const { id } = unwrap(questions.ask(workspace, laptop, question));
  expect(unwrap(await wait(laptop, id, 5))).toMatchObject({ id, state: 'open', answer: null });
  unwrap(questions.answer(workspace, id, 'A'));
  expect(unwrap(await wait(laptop, id))).toMatchObject({ state: 'answered', answer: 'A' });
  expect(questions.listAskedBy(workspace, laptop)).toMatchObject([{ id, answer: 'A' }]);
  const other = connect('Desktop');
  expect(await wait(other, id)).toMatchObject({ ok: false, problem: { code: 'not_found' } });
  expect(questions.listAskedBy(workspace, other)).toEqual([]);
});

test('dismissing, revoking, the client leaving and a day each end the wait', async () => {
  const { questions, workspace, laptop, clock, wait } = setUp();
  const ask = (text: string) => unwrap(questions.ask(workspace, laptop, { text, choices: [] })).id;
  const first = ask('One?');
  const dismissed = wait(laptop, first);
  unwrap(questions.dismiss(workspace, first));
  expect(unwrap(await dismissed)).toMatchObject({ state: 'dismissed', answer: null });

  const second = ask('Two?');
  const gone = new AbortController();
  const left = wait(laptop, second, 5_000, gone.signal);
  gone.abort();
  expect(questions.list(workspace)).toMatchObject([{ isWaitedFor: true }]);
  expect(unwrap(await left).state).toBe('open');
  expect(questions.list(workspace)).toMatchObject([{ id: second, isWaitedFor: false }]);
  clock.advance(24 * hour);
  expect(questions.list(workspace)).toEqual([]);
  expect(unwrap(await wait(laptop, second)).state).toBe('ended');
  expect(questions.answer(workspace, second, 'Late')).toMatchObject({ ok: false });

  const third = ask('Three?');
  const revoked = wait(laptop, third);
  unwrap(removeMcpConnection(workspace, laptop.connectionId));
  questions.endOrphans(workspace);
  expect(await revoked).toMatchObject({ ok: false, problem: { code: 'conflict' } });
  expect(questions.list(workspace)).toEqual([]);
});

test('asking the same again joins the open question, and a fourth is refused', () => {
  const { questions, workspace, laptop, connect, events } = setUp();
  const ask = (text: string, asker = laptop) =>
    questions.ask(workspace, asker, { text, choices: [] });
  const first = unwrap(ask('1?'));
  expect(unwrap(ask('1?')).id).toBe(first.id);
  expect(events).toHaveLength(1);
  unwrap(ask('2?'));
  unwrap(ask('3?'));
  expect(ask('4?')).toMatchObject({ ok: false, problem: { code: 'conflict' } });
  unwrap(ask('4?', connect('Desktop')));
  unwrap(questions.dismiss(workspace, first.id));
  unwrap(ask('4?'));
  expect(events).toHaveLength(6);
});

test("an agent's question lasts through a new connection, and ends with the agent", async () => {
  const { questions, workspace, clock, wait } = setUp();
  const agent = { id: 'a', title: 'Fix it', phase: 'running' } as StoredAgent;
  workspace.agents.save(agent);
  const connect = (): Asker => {
    renewAgentToken(workspace, clock, agent);
    const connectionId = workspace.mcpConnections.list().at(-1)?.id ?? '';
    return { connectionId, agentId: 'a', name: 'Agent Fix it' };
  };
  const { id } = unwrap(questions.ask(workspace, connect(), question));
  const again = connect();
  const waiting = wait(again, id);
  workspace.agents.save({ ...agent, phase: 'stopped' });
  questions.endOrphans(workspace);
  expect(unwrap(await waiting).state).toBe('ended');
  // Going on with the agent doesn't bring it back.
  workspace.agents.save(agent);
  expect(questions.list(workspace)).toEqual([]);
});

test('nothing in a question turns text around, and a choice is what is sent back', () => {
  const { questions, workspace, connect } = setUp();
  const asker = connect('Desk\u202etop\u0007');
  const text = 'Delete\u202e it?\u0000\nNow';
  const choices = ['Yes\u2066', 'Yes', 'No\nnever', '\u202e'];
  unwrap(questions.ask(workspace, asker, { text, choices }));
  expect(questions.list(workspace)).toMatchObject([
    { text: 'Delete it?\nNow', choices: ['Yes', 'No never'] },
  ]);
  expect(workspace.mcpConnections.list().map(({ name }) => name)).toContain('Desktop');
  const empty = questions.ask(workspace, asker, { text: ' \u202e ', choices: [] });
  expect(empty).toMatchObject({ ok: false, problem: { code: 'invalid' } });
});
