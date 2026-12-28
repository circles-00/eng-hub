import { expect, test } from 'bun:test';
import type { WorklogToSend } from '@eng/contracts';
import { addWorldTicket } from '@eng/testing';
import type { IssueTracker, OpenIssueTracker } from '../ports/issue-tracker';
import { removeConnection } from '../workspace/connections';
import { setUpDay } from './test-day';
import { addTimeEntry, changeTimeEntry, removeTimeEntry, toTimeEntry } from './timer';
import { createWorklogSender } from './worklogs';

const minute = 60_000;

/** One workspace with an hour on WEB-1. `wrap` changes how Jira behaves. */
function setUp(wrap: (tracker: IssueTracker) => Partial<IssueTracker> = () => ({})) {
  const day = setUpDay();
  const { context, world, connection } = day.makeWorkspace('Acme', 'https://acme.atlassian.net');
  addWorldTicket(world, { key: 'WEB-1', summary: 'First' });
  const openIssueTracker: OpenIssueTracker = (account) => {
    const tracker = day.openIssueTracker(account);
    return { ...tracker, ...wrap(tracker) };
  };
  const added = addTimeEntry(context, {
    ticketKey: 'WEB-1',
    startedAt: '2026-01-05T09:00:00.000Z',
    endedAt: '2026-01-05T10:00:00.000Z',
    comment: 'As shown',
  });
  if (!added.ok) throw new Error(added.problem.message);
  const entryId = added.value.id;

  const show = (id = entryId, connectionId = connection.id): WorklogToSend => {
    const stored = context.timeEntries.find(id);
    if (!stored) throw new Error('No such entry');
    const { ticketKey, startedAt, endedAt, comment, worklogId, site } = toTimeEntry(
      context,
      stored,
    );
    return {
      entryId: id,
      ticketKey,
      startedAt,
      endedAt: endedAt ?? '',
      comment,
      worklogId,
      connectionId: site?.connectionId ?? connectionId,
    };
  };
  const newSender = () => createWorklogSender({ openIssueTracker, clock: day.clock });
  const sender = newSender();
  const send = async (shown: WorklogToSend[] = [show()], by = sender) => {
    const sent = await by.send(context, shown);
    if (!sent.ok) throw new Error(sent.problem.message);
    return sent.value.results;
  };
  return {
    ...day,
    context,
    world,
    connection,
    entryId,
    show,
    sender,
    newSender,
    send,
    status: () => toTimeEntry(context, storedOf(context, entryId)).syncStatus,
    change: (patch: Parameters<typeof changeTimeEntry>[3]) =>
      changeTimeEntry(day.runningTimer, context, entryId, patch),
    worklogs: (key = 'WEB-1') => world.tickets.get(key)?.worklogs ?? [],
    actions: () => context.audit.page({ size: 50 }).entries.map(({ action }) => action),
  };
}

function storedOf(context: ReturnType<typeof setUp>['context'], entryId: string) {
  const stored = context.timeEntries.find(entryId);
  if (!stored) throw new Error('No such entry');
  return stored;
}

test('a sent entry is skipped, an edited one updates its worklog, and a refused one can be retried', async () => {
  const { context, world, send, show, change, worklogs, entryId, actions } = setUp();
  const other = addTimeEntry(context, {
    ticketKey: 'WEB-2',
    startedAt: '2026-01-05T10:00:00.000Z',
    endedAt: '2026-01-05T10:30:00.000Z',
  });
  if (!other.ok) throw new Error(other.problem.message);
  const both = () => [show(), show(other.value.id)];
  // Jira has no WEB-2 yet, so it surely saved nothing.
  expect((await send(both())).map(({ outcome }) => outcome)).toEqual(['created', 'failed']);
  addWorldTicket(world, { key: 'WEB-2', summary: 'Second' });
  expect((await send(both())).map(({ outcome }) => outcome)).toEqual(['skipped', 'created']);

  change({ endedAt: '2026-01-05T10:30:00.000Z', comment: 'More' });
  expect(await send()).toEqual([
    {
      entryId,
      ticketKey: 'WEB-1',
      outcome: 'updated',
      worklogId: worklogs()[0]?.id ?? '',
      problem: null,
    },
  ]);
  expect(worklogs()).toMatchObject([{ timeSpentSeconds: 5_400, comment: 'More' }]);
  expect(actions()).toEqual(expect.arrayContaining(['worklog_sent', 'worklog_updated']));
  expect(actions()).toContain('worklog_not_sent');
  expect(JSON.stringify(context.audit.page({ size: 50 }))).not.toContain('jira-secret');
});

test('a worklog that Jira saved without confirming it is found and not added again', async () => {
  const { world, send, worklogs, status } = setUp();
  world.loseAnswerForKey = 'WEB-1';
  expect(await send()).toMatchObject([{ outcome: 'created', worklogId: worklogs()[0]?.id }]);
  expect(await send()).toMatchObject([{ outcome: 'skipped' }]);
  expect(worklogs()).toHaveLength(1);
  expect(status()).toBe('synced');
});

test('when Jira can’t be asked either, nothing is sent until it can', async () => {
  let isAnswering = false;
  const { world, send, worklogs, status, actions } = setUp((tracker) => ({
    listWorklogs: async (key) =>
      isAnswering
        ? tracker.listWorklogs(key)
        : { ok: false, problem: { kind: 'unreachable', message: 'No answer.' } },
  }));
  world.loseAnswerForKey = 'WEB-1';
  expect(await send()).toMatchObject([{ outcome: 'unconfirmed' }]);
  expect(status()).toBe('unconfirmed');
  expect(actions()).toContain('worklog_unconfirmed');
  expect(await send()).toMatchObject([{ outcome: 'unconfirmed' }]);
  expect(worklogs()).toHaveLength(1);

  isAnswering = true;
  expect(await send()).toMatchObject([{ outcome: 'created', worklogId: worklogs()[0]?.id }]);
  expect(worklogs()).toHaveLength(1);
});

test('a worklog that is not in Jira is only sent again once Jira can’t be saving it any more', async () => {
  const { world, send, clock, worklogs } = setUp();
  world.failWorklogForKey = 'WEB-1';
  expect(await send()).toMatchObject([{ outcome: 'unconfirmed' }]);
  world.failWorklogForKey = undefined;
  expect(await send()).toMatchObject([
    { outcome: 'unconfirmed', problem: expect.stringContaining('may still be saving') },
  ]);
  expect(worklogs()).toHaveLength(0);
  clock.advance(2 * minute);
  expect(await send()).toMatchObject([{ outcome: 'created' }]);
  expect(worklogs()).toHaveLength(1);
});

test('the user can have it sent again at once, and even then it is not added twice', async () => {
  const { world, send, show, worklogs } = setUp();
  world.failWorklogForKey = 'WEB-1';
  await send();
  world.failWorklogForKey = undefined;
  expect(await send([{ ...show(), sendAgain: true }])).toMatchObject([{ outcome: 'created' }]);
  expect(await send([{ ...show(), sendAgain: true }])).toMatchObject([{ outcome: 'skipped' }]);
  expect(worklogs()).toHaveLength(1);
});

test('an unmarked worklog in Jira that may be the one is left for the user to decide', async () => {
  let isAnswering = false;
  const { world, send, show, change, clock, worklogs } = setUp((tracker) => ({
    listWorklogs: async (key) =>
      isAnswering
        ? tracker.listWorklogs(key)
        : { ok: false, problem: { kind: 'unreachable', message: 'No answer.' } },
  }));
  world.loseAnswerForKey = 'WEB-1';
  await send();
  world.loseAnswerForKey = undefined;
  isAnswering = true;
  const [worklog] = worklogs();
  if (worklog) worklog.marker = null;
  clock.advance(60 * minute);
  change({ endedAt: '2026-01-05T11:00:00.000Z' });
  expect(await send()).toMatchObject([
    { outcome: 'unconfirmed', problem: expect.stringContaining('same start and length') },
  ]);
  expect(worklogs()).toHaveLength(1);
  expect(await send([{ ...show(), sendAgain: true }])).toMatchObject([{ outcome: 'created' }]);
});

test('two sends at the same time add one worklog', async () => {
  const { send, worklogs } = setUp();
  const outcomes = (await Promise.all([send(), send()])).flat().map(({ outcome }) => outcome);
  expect(outcomes).toEqual(['created', 'failed']);
  expect(worklogs()).toHaveLength(1);
});

test('a hub that stopped while sending finds the worklog afterwards', async () => {
  const { context, send, show, newSender, worklogs } = setUp((tracker) => ({
    async addWorklog(...input) {
      await tracker.addWorklog(...input);
      return new Promise<never>(() => {});
    },
  }));
  void send();
  while (worklogs().length === 0) await Bun.sleep(1);
  expect(await send([show()], newSender())).toMatchObject([
    { outcome: 'created', worklogId: worklogs()[0]?.id },
  ]);
  expect(worklogs()).toHaveLength(1);
  expect(context.timeEntries.list()[0]?.attempt).toBeNull();
});

test('an entry edited after a lost answer updates the worklog that was saved', async () => {
  let isAnswering = false;
  const { world, send, change, worklogs, status } = setUp((tracker) => ({
    listWorklogs: async (key) =>
      isAnswering
        ? tracker.listWorklogs(key)
        : { ok: false, problem: { kind: 'unreachable', message: 'No answer.' } },
  }));
  world.loseAnswerForKey = 'WEB-1';
  await send();
  world.loseAnswerForKey = undefined;
  isAnswering = true;
  expect(change({ ticketKey: 'WEB-9' })).toMatchObject({ ok: false });
  change({ comment: 'Edited' });
  expect(await send()).toMatchObject([{ outcome: 'updated' }]);
  expect(worklogs()).toMatchObject([{ comment: 'Edited' }]);
  expect(status()).toBe('synced');
});

test('after an update with a lost answer, going back to the old values is sent too', async () => {
  const { world, send, change, worklogs, status } = setUp();
  await send();
  change({ comment: 'New' });
  world.loseAnswerForKey = 'WEB-1';
  expect(await send()).toMatchObject([{ outcome: 'failed' }]);
  world.loseAnswerForKey = undefined;
  change({ comment: 'As shown' });
  expect(status()).toBe('modified');
  expect(await send()).toMatchObject([{ outcome: 'updated' }]);
  expect(worklogs()).toMatchObject([{ comment: 'As shown' }]);
});

test.each(['adding', 'updating'])('an edit made while %s is kept', async (kind) => {
  let during = () => {};
  const { send, change, worklogs, entryId, context, status } = setUp((tracker) => ({
    async addWorklog(...input) {
      const answer = await tracker.addWorklog(...input);
      during();
      return answer;
    },
    async updateWorklog(...input) {
      const answer = await tracker.updateWorklog(...input);
      during();
      return answer;
    },
  }));
  if (kind === 'updating') {
    await send();
    change({ comment: 'Before' });
  }
  during = () => change({ comment: 'Meanwhile' });
  await send();
  expect(storedOf(context, entryId).comment).toBe('Meanwhile');
  expect(status()).toBe('modified');
  during = () => {};
  expect(await send()).toMatchObject([{ outcome: 'updated' }]);
  expect(worklogs()).toMatchObject([{ comment: 'Meanwhile' }]);
});

test('an entry deleted while it is sent stays deleted', async () => {
  const { send, context, entryId, runningTimer } = setUp((tracker) => ({
    async addWorklog(...input) {
      const answer = await tracker.addWorklog(...input);
      removeTimeEntry(runningTimer, context, entryId);
      return answer;
    },
  }));
  expect(await send()).toMatchObject([
    { outcome: 'created', problem: expect.stringContaining('still in Jira') },
  ]);
  expect(context.timeEntries.list()).toEqual([]);
});

test('an entry that changed since it was shown is refused, and nothing is sent', async () => {
  const { context, sender, show, change, worklogs } = setUp();
  const second = addTimeEntry(context, {
    ticketKey: 'WEB-1',
    startedAt: '2026-01-05T11:00:00.000Z',
    endedAt: '2026-01-05T12:00:00.000Z',
  });
  if (!second.ok) throw new Error(second.problem.message);
  const shown = [show(second.value.id), show()];
  change({ comment: 'Not seen' });
  expect(await sender.send(context, shown)).toMatchObject({
    ok: false,
    problem: { code: 'conflict' },
  });
  expect(worklogs()).toHaveLength(0);
});

test('an entry shown as new is refused when it would now update a worklog', async () => {
  const { context, sender, send, show, change } = setUp();
  const asNew = show();
  await send();
  change({ comment: 'Later' });
  const shown = { ...asNew, comment: 'Later' };
  expect(await sender.send(context, [shown])).toMatchObject({
    ok: false,
    problem: { code: 'conflict' },
  });
});

test('an update goes to the site the entry was first sent to', async () => {
  const { context, connect, connection, sender, send, show, change, worklogs, entryId } = setUp();
  const second = connect(context, 'https://side.atlassian.net');
  addWorldTicket(second.world, { key: 'WEB-1', summary: 'Same key' });
  await send();
  change({ comment: 'Later' });
  expect(
    await sender.send(context, [{ ...show(), connectionId: second.connection.id }]),
  ).toMatchObject({ ok: false, problem: { code: 'conflict' } });
  expect(await send()).toMatchObject([{ outcome: 'updated' }]);
  expect(worklogs()).toMatchObject([{ comment: 'Later' }]);
  expect(second.world.tickets.get('WEB-1')?.worklogs).toEqual([]);

  // The same site, connected again, is still that site.
  removeConnection(context, connection.id);
  change({ comment: 'Latest' });
  expect(toTimeEntry(context, storedOf(context, entryId)).site).toEqual({
    connectionId: null,
    host: 'acme.atlassian.net',
  });
  expect(await send([show(entryId, second.connection.id)])).toMatchObject([
    { outcome: 'failed', problem: expect.stringContaining('acme.atlassian.net') },
  ]);
  connect(context, 'https://acme.atlassian.net');
  expect(await send()).toMatchObject([{ outcome: 'updated' }]);
  expect(worklogs()).toMatchObject([{ comment: 'Latest' }]);
});
