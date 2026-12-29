import { expect, test } from 'bun:test';
import {
  addNote,
  addWorldChange,
  createFakeClock,
  createFakeForge,
  createFakeWorkspaceContexts,
  createForgeWorld,
} from '@eng/testing';
import { saveConnection } from '../workspace/connections';
import { hideChanges } from './hide';
import { createReviewInbox } from './inbox';
import { markHandled, openChange } from './open-change';
import { readUnresolved } from './unresolved';

const minute = 60_000;

function start() {
  const clock = createFakeClock();
  const workspace = createFakeWorkspaceContexts(clock).create('acme');
  const world = createForgeWorld();
  const read: number[] = [];
  let refusal: 'rate_limited' | 'refused' | null = null;
  const openForge = () => {
    const forge = createFakeForge(world);
    return {
      ...forge,
      readThreads: async (ref: Parameters<typeof forge.readThreads>[0]) => {
        read.push(ref.number);
        return refusal
          ? ({ ok: false, problem: { kind: refusal, message: 'Not now.' } } as const)
          : forge.readThreads(ref);
      },
    };
  };
  const connection = saveConnection(workspace, { service: 'github', label: 'Work', token: 't' });
  if (!connection.ok) throw new Error(connection.problem.message);
  const services = { openForge, clock };
  const inbox = createReviewInbox(services);
  const comments = () =>
    workspace.changes
      .list()
      .map((change) => readUnresolved(workspace, change)?.map(({ body }) => body));
  /** The numbers of the changes whose comments were asked for. */
  const refresh = async (isUrgent = false) => {
    read.length = 0;
    await inbox.refresh(workspace, { isUrgent });
    return read.toSorted((a, b) => a - b);
  };
  const refuse = (kind: typeof refusal) => {
    refusal = kind;
  };
  return { clock, workspace, world, services, inbox, comments, refresh, refuse };
}

test('comments on the user’s own changes are known without opening them', async () => {
  const hub = start();
  const mine = addWorldChange(hub.world, { number: 1, author: 'sam' });
  addWorldChange(hub.world, { number: 2, author: 'ana' });
  addNote(mine, { body: `<!-- bot -->Why\n\nnot ${'x'.repeat(300)}` });
  addNote(mine, { body: 'My own words', author: 'sam' });
  addNote(mine, { body: 'Settled', resolved: true, place: { kind: 'file', path: 'a.ts' } });

  expect(await hub.refresh()).toEqual([1]);
  const [[comment, ...others] = []] = hub.comments();
  expect(comment).toStartWith('Why not xxx');
  expect(comment).toHaveLength(180);
  expect(others).toEqual([]);
});

test('only changes with news are asked about again', async () => {
  const hub = start();
  const one = addWorldChange(hub.world, { number: 1, author: 'sam' });
  addWorldChange(hub.world, { number: 2, author: 'sam' });
  expect(await hub.refresh()).toEqual([1, 2]);
  hub.clock.advance(6 * minute);
  expect(await hub.refresh()).toEqual([]);

  addNote(one, { body: 'Empty lists?' });
  one.updatedAt = hub.clock.now().toISOString();
  hub.clock.advance(6 * minute);
  expect(await hub.refresh()).toEqual([1]);
  // Refresh looks whether they are settled, which GitHub doesn't count as an update.
  expect(await hub.refresh()).toEqual([]);
  expect(await hub.refresh(true)).toEqual([1]);
});

test('a change that the user opened or hid is not asked about', async () => {
  const hub = start();
  addNote(addWorldChange(hub.world, { number: 1, author: 'sam' }), { body: 'Empty lists?' });
  addWorldChange(hub.world, { number: 2, author: 'sam' });
  await hub.refresh();
  const [opened, hidden] = hub.workspace.changes.list();
  if (!opened || !hidden) throw new Error('expected two changes');
  for (const change of [opened, hidden]) {
    const { feedback: _, ...rest } = change;
    hub.workspace.changes.save(rest);
  }
  await openChange(hub.workspace, hub.services, opened.id, { saved: false });
  hideChanges(hub.workspace, hub.clock, [hidden.id]);
  expect(await hub.refresh()).toEqual([]);
  expect(hub.comments()[0]).toEqual(['Empty lists?']);
});

test('each round asks about a few, and stops when the forge asks to slow down', async () => {
  const hub = start();
  for (let number = 1; number <= 14; number += 1) {
    addWorldChange(hub.world, { number, author: 'sam' });
  }
  expect(await hub.refresh()).toHaveLength(10);
  // The user looks at the list of them, so none is left out.
  const { groups } = await hub.inbox.read(hub.workspace, { list: 'mine', isUrgent: false });
  expect(groups.flatMap(({ changes }) => changes).map((each) => each.unresolvedComments)).toEqual(
    Array.from({ length: 14 }, () => 0),
  );
  expect(await hub.refresh()).toEqual([]);

  for (const change of hub.world.changes) change.updatedAt = '2026-01-06T09:00:00.000Z';
  hub.refuse('rate_limited');
  hub.clock.advance(6 * minute);
  expect((await hub.refresh()).length).toBeLessThanOrEqual(4);
  expect(hub.workspace.changeLists.list()[0]?.problem?.message).toBe('Not now.');
});

test('a change that can’t be read keeps what was known, and waits before the next try', async () => {
  const hub = start();
  const change = addWorldChange(hub.world, { number: 1, author: 'sam' });
  addNote(change, { body: 'Empty lists?' });
  await hub.refresh();
  change.updatedAt = '2026-01-06T09:00:00.000Z';
  hub.refuse('refused');
  hub.clock.advance(6 * minute);
  expect(await hub.refresh()).toEqual([1]);
  expect(hub.comments()).toEqual([['Empty lists?']]);
  hub.clock.advance(6 * minute);
  expect(await hub.refresh()).toEqual([]);
  hub.clock.advance(30 * minute);
  expect(await hub.refresh()).toEqual([1]);
});

test('a commit answers comments, a merge does not, and what is handled opens with a new comment', async () => {
  const hub = start();
  const change = addWorldChange(hub.world, { number: 1, author: 'sam' });
  const { id: first } = addNote(change, { body: 'Empty lists?' });
  const list = async () => {
    const { groups } = await hub.inbox.read(hub.workspace, { list: 'mine', isUrgent: true });
    return groups[0]?.changes[0]?.unresolvedComments;
  };
  expect(await list()).toBe(1);
  change.commits.push({ subject: 'Up', authoredAt: '2026-01-02T11:00:00.000Z', isMerge: true });
  expect(await list()).toBe(1);

  const [stored] = hub.workspace.changes.list();
  if (!stored) throw new Error('It is gone');
  const { id } = stored;
  const open = async () => {
    const opened = await openChange(hub.workspace, hub.services, id, { saved: false });
    if (!opened.ok) throw new Error(opened.problem.message);
    const { unresolved, handled, change: shown } = opened.value;
    return { unresolved, handled, count: shown.unresolvedComments };
  };
  const threadId = `thread-${first}`;
  expect(await open()).toEqual({ unresolved: [threadId], handled: [], count: 1 });
  const mark = (commentId: string | null) =>
    markHandled(hub.workspace, id, { threadId, commentId });
  expect(mark('gone')).toMatchObject({ ok: false });
  expect(mark(String(first))).toMatchObject({ ok: true });
  expect(await open()).toEqual({ unresolved: [], handled: [threadId], count: 0 });
  expect(await list()).toBe(0);
  mark(null);
  expect(await open()).toEqual({ unresolved: [threadId], handled: [], count: 1 });
  mark(String(first));
  addNote(change, { body: 'And nulls?', answers: first, at: '2026-01-02T12:00:00.000Z' });
  expect(await open()).toEqual({ unresolved: [threadId], handled: [], count: 1 });

  change.commits.push({ subject: 'Nulls', authoredAt: '2026-01-02T13:00:00.000Z', isMerge: false });
  hub.clock.advance(minute);
  expect(await list()).toBe(0);
  expect(await open()).toEqual({ unresolved: [], handled: [], count: 0 });
});
