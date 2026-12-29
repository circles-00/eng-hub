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
import { readFeedback } from './feedback';
import { hideChanges } from './hide';
import { createReviewInbox } from './inbox';
import { openChange } from './open-change';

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
      .map((change) => readFeedback(workspace, change).comments.map(({ body }) => body));
  /** The numbers of the changes whose comments were asked for. */
  const refresh = async (isUrgent = false) => {
    read.length = 0;
    await inbox.refresh(workspace, { isUrgent });
    return read.toSorted((a, b) => a - b);
  };
  const refuse = (kind: typeof refusal) => {
    refusal = kind;
  };
  return { clock, workspace, world, services, comments, refresh, refuse };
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
  expect(await hub.refresh()).toHaveLength(4);
  expect(await hub.refresh()).toEqual([]);

  for (const change of hub.world.changes) change.updatedAt = '2026-01-06T09:00:00.000Z';
  hub.refuse('rate_limited');
  hub.clock.advance(6 * minute);
  expect((await hub.refresh()).length).toBeLessThanOrEqual(2);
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
