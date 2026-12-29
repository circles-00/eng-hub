import { expect, spyOn, test } from 'bun:test';
import { createFakeAgentRuntime, setUpDay } from '@eng/testing';
import type { AgentLaunch } from '../ports/agent-runtime';
import type { StoredAgent, StoredMachine } from '../ports/records';
import type { Result } from '../result';
import { createTerminals } from './terminals';

const machine: StoredMachine = {
  ...{ id: 'm', device: 'laptop', system: 'linux', login: null, ownClaude: false, check: null },
} as StoredMachine;

async function setUp() {
  const workspace = setUpDay().makeWorkspace('Acme', 'https://acme.atlassian.net').context;
  workspace.machines.save(machine);
  const fake = createFakeAgentRuntime();
  const host = { machine, session: `eng-${workspace.id}` };
  const launch = { agentId: 'agent', tool: 'claude', prompt: 'Hi', folder: '/work/web' };
  await fake.runtime.start(host, launch as AgentLaunch);
  workspace.agents.save({ id: 'agent', title: 'Fix the refund', machineId: 'm' } as StoredAgent);
  const terminals = createTerminals({ runtime: fake.runtime });
  const open = async (
    place: 'right' | 'below' | 'tab' | 'space',
    from: string | null = 'agent',
  ) => {
    const id = crypto.randomUUID();
    return {
      id,
      now: unwrap(await terminals.change(workspace, 'm', { do: 'open', id, from, place })),
    };
  };
  return { workspace, fake, host, terminals, open };
}

function unwrap<Value>(result: Result<Value>): Value {
  if (!result.ok) throw new Error(result.problem.message);
  return result.value;
}

test('an agent has a space, and a shell beside it opens in its folder', async () => {
  const { workspace, terminals, open } = await setUp();
  const { id, now } = await open('right');
  expect(now.spaces.map(({ tabs }) => tabs.map(({ columns }) => columns))).toEqual([
    [[['agent'], [id]]],
  ]);
  expect(now.terminals).toEqual([
    { id: 'agent', kind: 'agent', title: 'Fix the refund', running: null },
    { id, kind: 'shell', title: '/work/web', running: null },
  ]);
  expect(unwrap(await terminals.read(workspace, 'm'))).toEqual(now);
});

test('asking several times opens one, and what is gone is not acted on', async () => {
  const { workspace, fake, terminals } = await setUp();
  const opened = spyOn(fake.runtime, 'openShell');
  const id = crypto.randomUUID();
  const same = { do: 'open', id, from: 'agent', place: 'tab' } as const;
  await Promise.all([1, 2, 3].map(() => terminals.change(workspace, 'm', same)));
  await terminals.change(workspace, 'm', same);
  expect(opened).toHaveBeenCalledTimes(1);
  const now = unwrap(await terminals.read(workspace, 'm'));
  expect(now.spaces[0]?.tabs.flatMap(({ columns }) => columns.flat())).toEqual(['agent', id]);

  const gone = { ok: false, problem: { code: 'not_found' } };
  const other = crypto.randomUUID();
  expect(
    await terminals.change(workspace, 'm', { do: 'open', id: other, from: 'gone', place: 'tab' }),
  ).toMatchObject(gone);
  expect(
    await terminals.change(workspace, 'm', { do: 'zoom', id: 'gone', on: true }),
  ).toMatchObject(gone);
  expect(fake.shells.size).toBe(1);
});

test('two pages that change something at once both have their way', async () => {
  const { workspace, terminals, open } = await setUp();
  const [first, second] = [await open('tab'), await open('space')];
  const rename = (what: 'tab' | 'space', id: string, name: string) =>
    terminals.change(workspace, 'm', { do: 'rename', what, id, name });
  await Promise.all([rename('tab', first.id, 'Server'), rename('space', second.id, 'Notes')]);
  const { spaces } = unwrap(await terminals.read(workspace, 'm'));
  expect(spaces[0]?.tabs[1]?.name).toBe('Server');
  expect(spaces[1]?.name).toBe('Notes');
});

test('what runs is told before it is closed, and again when something else runs by then', async () => {
  const { workspace, fake, terminals, open } = await setUp();
  const { id } = await open('tab');
  const close = (accepted: { id: string; programs: string[] }[] = []) =>
    terminals.close(workspace, 'm', { what: 'tab', id, accepted });
  fake.shells.get(id)?.running.push('vim');
  const running = [{ id, programs: ['vim'] }];
  expect(unwrap(await close())).toEqual({ closed: false, running });
  fake.shells.get(id)?.running.push('make');
  expect(unwrap(await close(running))).toMatchObject({ closed: false });
  const closed = unwrap(await close([{ id, programs: ['vim', 'make'] }]));
  expect(closed).toMatchObject({ closed: true, now: { terminals: [{ id: 'agent' }] } });
  expect(fake.shells.size).toBe(0);
  expect(workspace.audit.page({ size: 9 }).entries.map(({ action }) => action)).toContain(
    'shell_closed',
  );
  expect(unwrap(await close())).toMatchObject({ closed: true });
});

test('an agent is never closed with what is around it', async () => {
  const { workspace, fake, terminals, open } = await setUp();
  await open('right');
  for (const [what, id] of [
    ['terminal', 'agent'],
    ['tab', 'agent'],
    ['space', 'agent'],
  ] as const) {
    expect(await terminals.close(workspace, 'm', { what, id, accepted: [] })).toMatchObject({
      problem: { code: 'conflict' },
    });
  }
  expect(fake.isRunning('agent')).toBe(true);
  expect(fake.shells.size).toBe(1);
});

test('only a shell of this workspace is opened by its ID', async () => {
  const { workspace, terminals, open } = await setUp();
  const { id } = await open('tab');
  const show = async (name: string) =>
    unwrap(await terminals.openShell(workspace, 'm', name, { columns: 80, rows: 24 }, () => {}));
  expect(await show('agent')).toBeUndefined();
  expect(await show('gone')).toBeUndefined();
  expect(await show(id)).toBeDefined();
});

test('a machine that does not answer says so, and changes nothing', async () => {
  const { workspace, fake, terminals } = await setUp();
  fake.setUnreachable('laptop', 'no_answer');
  const id = crypto.randomUUID();
  for (const result of [
    await terminals.read(workspace, 'm'),
    await terminals.change(workspace, 'm', { do: 'open', id, from: null, place: 'space' }),
    await terminals.close(workspace, 'm', { what: 'terminal', id, accepted: [] }),
  ]) {
    expect(result).toMatchObject({ ok: false, problem: { code: 'unavailable' } });
  }
  expect(fake.shells.size).toBe(0);
});
