import { describe, expect, test } from 'bun:test';
import type { TimeSpent } from '@eng/contracts';
import { addWorldTicket, setUpDay } from '@eng/testing';
import { newId } from '../new-id';
import type { OpenForge } from '../ports/forge';
import type { IssueTracker, IssueTrackerResult, TrackerWorkflow } from '../ports/issue-tracker';
import { checkConnection } from '../reviews/account';
import { addDayNote, changeDayNote, listDayNotes, removeDayNote } from './notes';
import { listTickets, readTicket, readTicketRecord, transitionTicket } from './tickets';
import {
  addTimeEntries,
  addTimeEntry,
  changeTimeEntry,
  listRecentTickets,
  listTimeSummary,
  readRunningTimer,
  removeTimeEntry,
  startTimer,
  stopRunningTimer,
} from './timer';
import { readAllWorkspacesToday, readToday } from './today';
import { createWorkflows } from './workflows';

const unusedForge: OpenForge = () => {
  throw new Error('Forge not expected');
};

describe('Jira connections & tickets (DY-1, DY-2, SY-6, SY-7)', () => {
  test('verifies a Jira connection and lists/reads/transitions tickets with linked changes and audit', async () => {
    const { makeWorkspace, openIssueTracker, services } = setUpDay();
    const { context, world, connection } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const verified = await checkConnection(
      context,
      unusedForge,
      connection.id,
      services.clock,
      openIssueTracker,
    );
    expect(verified).toEqual({ ok: true, value: { account: 'Sam Rivera (sam@acme.com)' } });

    context.projects.save({
      id: 'proj-1',
      connectionId: 'gh-1',
      service: 'github',
      repository: 'acme/web',
      url: 'https://github.com/acme/web',
      baseBranch: 'main',
      jiraKeys: ['WEB'],
      checkouts: {},
    });
    context.connections.add({
      id: 'gh-1',
      service: 'github',
      label: 'GitHub',
      address: null,
      email: null,
      lastCheck: null,
    });
    context.changes.save({
      id: 'chg-1',
      connectionId: 'gh-1',
      listed: {
        repository: 'acme/web',
        number: 42,
        title: 'WEB-101: Add keyboard navigation',
        author: 'sam',
        url: 'https://github.com/acme/web/pull/42',
        createdAt: '2026-01-05T08:00:00.000Z',
        updatedAt: '2026-01-05T08:30:00.000Z',
        draft: false,
        sourceBranch: 'feat/web-101-keys',
        targetBranch: 'main',
        headCommit: 'a'.repeat(40),
        fromFork: false,
        size: { files: 2, additions: 40, deletions: 5 },
        checks: 'passed',
        conflicts: false,
        changesRequested: [],
        approvals: { by: [], enough: true },
        mine: true,
        request: null,
        reviewed: null,
      },
      hidden: null,
      looked: null,
      reviewedCommit: null,
    });

    addWorldTicket(world, {
      key: 'WEB-101',
      summary: 'Keyboard navigation',
      status: 'In Progress',
      statusCategory: 'in_progress',
    });
    addWorldTicket(world, {
      key: 'WEB-102',
      summary: 'Empty state polish',
      status: 'To Do',
      statusCategory: 'todo',
    });

    const listed = await listTickets(context, services, connection.id);
    if (!listed.ok) throw new Error(listed.problem.message);
    expect(listed.value.complete).toBe(true);
    expect(listed.value.tickets.map((ticket) => ticket.key)).toEqual(['WEB-101', 'WEB-102']);
    expect(listed.value.workflows.map(({ projectKey }) => projectKey)).toEqual(['WEB']);
    expect(listed.value.tickets[0]?.projectName).toBe('acme/web');

    const detail = await readTicket(context, services, connection.id, 'WEB-101');
    expect(detail).toMatchObject({ ok: true, value: { summary: 'Keyboard navigation' } });
    const record = readTicketRecord(services, context, { ticketKey: 'WEB-101' });
    expect(record.linkedChanges.map(({ id }) => id)).toEqual(['chg-1']);
    expect(record).toMatchObject({ projectName: 'acme/web', linkedAgents: [], trackedSeconds: 0 });

    const moved = await transitionTicket(context, services, connection.id, 'WEB-101', '31');
    expect(moved).toEqual({
      ok: true,
      value: { status: 'In Review', statusCategory: 'in_progress' },
    });

    const audit = context.audit.page({ size: 10 }).entries;
    expect(audit[0]).toMatchObject({
      action: 'ticket_status_changed',
      subject: 'WEB-101: In Progress to In Review on acme.atlassian.net',
    });
    expect(JSON.stringify(audit)).not.toContain('jira-secret');
  });

  test('a failing Jira site leaves what the hub knows about a ticket', async () => {
    const { makeWorkspace, services } = setUpDay();
    const { context, world, connection } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const input = { ticketKey: 'WEB-1', ticketSummary: 'Fix auth', connectionId: connection.id };
    startTimer(services, context.id, input);
    addDayNote(context, services.clock, { kind: 'risk', text: 'Expiry', ticketKey: 'WEB-1' });
    world.outage = 'down';

    for (const answer of [
      await listTickets(context, services, connection.id),
      await readTicket(context, services, connection.id, 'WEB-1'),
    ]) {
      expect(answer).toMatchObject({ ok: false, problem: { code: 'unavailable' } });
    }
    expect(readTicketRecord(services, context, { ticketKey: 'WEB-1' })).toMatchObject({
      summary: 'Fix auth',
      timeEntries: [{ ticketKey: 'WEB-1' }],
      notes: [{ text: 'Expiry' }],
    });
  });

  test('the same ticket key on two sites is two tickets, each with its own time', async () => {
    const { makeWorkspace, connect, services, clock } = setUpDay();
    const { context, world, connection } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const second = connect(context, 'https://side.atlassian.net');
    addWorldTicket(world, { key: 'WEB-1', summary: 'First site' });
    addWorldTicket(second.world, { key: 'WEB-1', summary: 'Second site' });

    const read = await readTicket(context, services, second.connection.id, 'WEB-1');
    expect(read).toMatchObject({
      ok: true,
      value: { summary: 'Second site', site: 'side.atlassian.net' },
    });

    startTimer(services, context.id, { ticketKey: 'WEB-1', connectionId: connection.id });
    clock.advance(60_000);
    const switched = startTimer(services, context.id, {
      ticketKey: 'WEB-1',
      connectionId: second.connection.id,
    });
    expect(switched).toMatchObject({ ok: true, value: { stopped: { entry: {} } } });
    clock.advance(120_000);
    const trackedOn = (connectionId: string) =>
      readTicketRecord(services, context, { ticketKey: 'WEB-1', connectionId }).trackedSeconds;
    expect([trackedOn(connection.id), trackedOn(second.connection.id)]).toEqual([60, 120]);
  });
});

const clock9to = (endedAt: string | null) =>
  ({ kind: 'clock', startedAt: '2026-01-05T09:00:00.000Z', endedAt }) as const;

describe('How projects work (DY-1)', () => {
  test('is read once an hour, with the old answer used while Jira is asked again', async () => {
    const { makeWorkspace, services, clock } = setUpDay();
    const { context, world, connection } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    addWorldTicket(world, { key: 'WEB-1', summary: 'One' });
    const workflows = createWorkflows(clock);
    const firstStatus = async () => {
      const listed = await listTickets(context, { ...services, workflows }, connection.id);
      if (!listed.ok) throw new Error(listed.problem.message);
      return listed.value.workflows[0]?.statuses[0]?.name;
    };
    expect(await firstStatus()).toBe('To Do');
    world.statuses.set('WEB', [{ name: 'Ready', category: 'todo' }]);
    expect(await firstStatus()).toBe('To Do');
    clock.advance(60 * 60_000);
    expect(await firstStatus()).toBe('To Do');
    expect(await firstStatus()).toBe('Ready');

    // Refresh doesn't wait for the hour to end.
    world.statuses.set('WEB', [{ name: 'Backlog', category: 'todo' }]);
    expect(await firstStatus()).toBe('Ready');
    const again = await listTickets(context, { ...services, workflows }, connection.id, true);
    expect(again).toMatchObject({
      ok: true,
      value: { workflows: [{ statuses: [{ name: 'Backlog' }] }], workflowsPending: false },
    });
  });

  test('holds the tickets up only briefly when Jira is slow, and is asked again after a failure', async () => {
    const { makeWorkspace, services, clock } = setUpDay();
    const { context, connection } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const workflows = createWorkflows(clock, 10);
    const answer = Promise.withResolvers<IssueTrackerResult<TrackerWorkflow>>();
    let asked = 0;
    const tracker: IssueTracker = {
      ...services.openIssueTracker({
        address: 'https://acme.atlassian.net',
        email: 'sam@acme.com',
        token: 'token',
      }),
      readWorkflow: () => {
        asked += 1;
        return answer.promise;
      },
    };
    const read = () => workflows.read(context, connection.id, tracker, 'WEB', false);
    const unknown = {
      workflow: { projectKey: 'WEB', statuses: [], hasSprints: null },
      pending: true,
    };
    expect(await read()).toEqual(unknown);
    expect(await read()).toEqual(unknown);
    expect(asked).toBe(1);
    answer.resolve({ ok: false, problem: { kind: 'unreachable', message: 'No answer' } });
    await Bun.sleep(0);
    await read();
    expect(asked).toBe(1);
    clock.advance(60_000);
    await read();
    expect(asked).toBe(2);
  });
});

describe('Time logged by hand (DY-3, DY-4)', () => {
  test('keeps the day it was given and gains or loses a start when edited', () => {
    const { services, makeWorkspace } = setUpDay();
    const { context, connection } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const spent = { kind: 'day', day: '2026-01-04', seconds: 5_400 } as const;
    const added = addTimeEntry(context, {
      entryId: newId(),
      ticketKey: 'web-1',
      ticketSummary: 'Fix auth',
      connectionId: connection.id,
      spent,
    });
    if (!added.ok) throw new Error(added.problem.message);
    expect(added.value).toMatchObject({
      ticketKey: 'WEB-1',
      connectionId: connection.id,
      spent,
      comment: '',
    });
    const change = (patch: Parameters<typeof changeTimeEntry>[3]) =>
      changeTimeEntry(services.runningTimer, context, added.value.id, patch);
    const timed = clock9to('2026-01-05T09:30:00.000Z');
    expect(change({ spent: timed, comment: 'Pairing' })).toMatchObject({
      ok: true,
      value: { spent: timed, comment: 'Pairing', ticketSummary: 'Fix auth' },
    });
    expect(change({ spent })).toMatchObject({ ok: true, value: { spent, comment: 'Pairing' } });
    expect(change({ ticketKey: 'WEB-2' })).toMatchObject({
      ok: true,
      value: { ticketKey: 'WEB-2', ticketSummary: null, connectionId: null, spent },
    });
    expect(change({ spent: clock9to(null) })).toMatchObject({
      ok: false,
      problem: { code: 'invalid' },
    });
  });

  test('a batch logs every entry or refuses the whole batch when one is invalid', () => {
    const { makeWorkspace } = setUpDay();
    const { context, connection } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const bad = addTimeEntries(context, [
      {
        entryId: newId(),
        ticketKey: 'web-1',
        connectionId: connection.id,
        spent: { kind: 'day', day: '2026-01-05', seconds: 1_800 },
      },
      {
        entryId: newId(),
        ticketKey: 'web-2',
        connectionId: 'missing-site',
        spent: { kind: 'day', day: '2026-01-05', seconds: 3_600 },
      },
    ]);
    expect(bad).toMatchObject({ ok: false, problem: { code: 'not_found' } });
    expect(context.timeEntries.list()).toEqual([]);

    const added = addTimeEntries(context, [
      {
        entryId: newId(),
        ticketKey: 'web-1',
        connectionId: connection.id,
        spent: { kind: 'day', day: '2026-01-05', seconds: 1_800 },
        comment: 'Review',
      },
      {
        entryId: newId(),
        ticketKey: 'web-2',
        spent: { kind: 'day', day: '2026-01-04', seconds: 3_600 },
      },
    ]);
    if (!added.ok) throw new Error(added.problem.message);
    expect(added.value).toMatchObject([
      {
        ticketKey: 'WEB-1',
        connectionId: connection.id,
        spent: { kind: 'day', day: '2026-01-05', seconds: 1_800 },
        comment: 'Review',
      },
      {
        ticketKey: 'WEB-2',
        connectionId: null,
        spent: { kind: 'day', day: '2026-01-04', seconds: 3_600 },
        comment: '',
      },
    ]);
    expect(context.timeEntries.list()).toHaveLength(2);
  });

  test('an entry is added once per ID, and a deleted one stays deleted', () => {
    const { services, makeWorkspace } = setUpDay();
    const { context } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const other = makeWorkspace('Other', 'https://other.atlassian.net').context;
    const entryId = newId();
    const log = (workspace: typeof context, comment: string) =>
      addTimeEntry(workspace, {
        entryId,
        ticketKey: 'WEB-1',
        spent: { kind: 'day', day: '2026-01-05', seconds: 3_600 },
        comment,
      });
    const total = (workspace: typeof context) =>
      listTimeSummary(services, workspace, { tz: 'UTC' }).dayTotals.totalSeconds;

    const first = log(context, 'First');
    expect(log(context, 'Late')).toEqual(first);
    expect(total(context)).toBe(3_600);

    // Workspaces know nothing of each other's IDs.
    expect(log(other, 'Elsewhere')).toMatchObject({ ok: true, value: { comment: 'Elsewhere' } });
    expect(removeTimeEntry(services.runningTimer, other, entryId).ok).toBe(true);
    expect(log(context, 'Late')).toEqual(first);

    expect(removeTimeEntry(services.runningTimer, context, entryId).ok).toBe(true);
    expect(log(context, 'Back')).toMatchObject({ ok: false, problem: { code: 'conflict' } });
    expect(total(context)).toBe(0);
  });

  test('a running entry stays running until it gets a duration', () => {
    const { services, makeWorkspace } = setUpDay();
    const { context } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const started = startTimer(services, context.id, { ticketKey: 'WEB-1' });
    if (!started.ok) throw new Error(started.problem.message);
    const change = (spent: TimeSpent) =>
      changeTimeEntry(services.runningTimer, context, started.value.timer.entryId, { spent });
    const earlier = {
      kind: 'clock',
      startedAt: '2026-01-05T08:00:00.000Z',
      endedAt: null,
    } as const;
    expect(change(earlier).ok).toBe(true);
    expect(readRunningTimer(services)?.startedAt).toBe('2026-01-05T08:00:00.000Z');
    expect(change({ kind: 'day', day: '2026-01-05', seconds: 3_600 }).ok).toBe(true);
    expect(readRunningTimer(services)).toBeNull();
  });

  test('entries saved while time could still be sent to Jira stay readable', () => {
    const { services, makeWorkspace } = setUpDay();
    const { context, connection } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const old = {
      id: 'old',
      ticketKey: 'WEB-1',
      ticketSummary: 'Fix auth',
      startedAt: '2026-01-05T09:00:00.000Z',
      endedAt: '2026-01-05T10:00:00.000Z',
      comment: 'Sent once',
      site: { connectionId: connection.id, address: 'https://acme.atlassian.net' },
      worklog: { id: '1001', syncedAt: '2026-01-05T10:00:00.000Z', fingerprint: '{}' },
      attempt: null,
    };
    context.timeEntries.save(old);
    const summary = listTimeSummary(services, context, { tz: 'UTC' });
    expect(summary.dayEntries).toEqual([
      {
        id: 'old',
        ticketKey: 'WEB-1',
        ticketSummary: 'Fix auth',
        comment: 'Sent once',
        connectionId: connection.id,
        redmine: null,
        spent: clock9to('2026-01-05T10:00:00.000Z'),
      },
    ]);
    expect(summary.dayTotals.totalSeconds).toBe(3_600);
  });

  test('recent tickets are those last logged on, each once', () => {
    const { makeWorkspace } = setUpDay();
    const { context } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const log = (ticketKey: string, ticketSummary?: string) =>
      addTimeEntry(context, {
        entryId: newId(),
        ticketKey,
        ticketSummary,
        spent: { kind: 'day', day: '2026-01-05', seconds: 60 },
      });
    log('WEB-1', 'One');
    log('WEB-2');
    log('WEB-1');
    expect(listRecentTickets(context)).toEqual([
      { ticketKey: 'WEB-1', ticketSummary: 'One', connectionId: null },
      { ticketKey: 'WEB-2', ticketSummary: null, connectionId: null },
    ]);
  });
});

describe('Global single running timer across workspaces (DY-3)', () => {
  test('starting a timer in workspace B stops workspace A timer, saves its end time, and notifies', () => {
    const { services, makeWorkspace, clock } = setUpDay();
    const acme = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const side = makeWorkspace('Side', 'https://side.atlassian.net');

    const first = startTimer(services, acme.workspace.id, {
      ticketKey: 'WEB-10',
      ticketSummary: 'Fix auth',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.stopped).toBeNull();
    expect(readRunningTimer(services)).toMatchObject({
      workspaceId: acme.workspace.id,
      ticketKey: 'WEB-10',
    });

    // Advance 15 minutes, then start a timer in Side workspace.
    clock.advance(15 * 60 * 1_000);
    const second = startTimer(services, side.workspace.id, {
      ticketKey: 'BOX-2',
      ticketSummary: 'Build feed',
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.stopped).toEqual({
      workspaceId: acme.workspace.id,
      workspaceName: 'Acme',
      entry: { ticketKey: 'WEB-10', durationSeconds: 900 },
    });

    // Acme's entry was saved with an end time; global pointer now points to Side.
    const acmeEntry = acme.context.timeEntries.find(first.value.timer.entryId);
    expect(acmeEntry).toHaveProperty('endedAt', '2026-01-05T09:15:00.000Z');
    expect(readRunningTimer(services)).toMatchObject({
      workspaceId: side.workspace.id,
      ticketKey: 'BOX-2',
    });

    clock.advance(60 * 1_000);
    const stopped = stopRunningTimer(services);
    expect(stopped.stopped?.entry?.durationSeconds).toBe(60);
    expect(readRunningTimer(services)).toBeNull();
  });

  test('a timer in a damaged workspace runs on, and shows again once that is repaired', () => {
    const { services, makeWorkspace, damaged } = setUpDay();
    const acme = makeWorkspace('Acme', 'https://acme.atlassian.net');
    startTimer(services, acme.context.id, { ticketKey: 'WEB-1' });
    damaged.add(acme.context.id);
    expect(readRunningTimer(services)).toBeNull();
    damaged.clear();
    expect(readRunningTimer(services)?.ticketKey).toBe('WEB-1');
  });

  test('starting another stops the one in a damaged workspace at that moment', () => {
    const { services, makeWorkspace, clock, damaged } = setUpDay();
    const acme = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const side = makeWorkspace('Side', 'https://side.atlassian.net');
    startTimer(services, acme.context.id, { ticketKey: 'WEB-1' });
    damaged.add(acme.context.id);
    clock.advance(10 * 60_000);
    const second = startTimer(services, side.context.id, { ticketKey: 'BOX-1' });
    expect(second).toMatchObject({
      ok: true,
      value: { stopped: { workspaceName: 'Acme', entry: null } },
    });
    clock.advance(10 * 60_000);
    // Also when the second one was stopped before the repair.
    stopRunningTimer(services);
    clock.advance(60_000);
    damaged.clear();

    expect(readRunningTimer(services)).toBeNull();
    const { dayEntries } = listTimeSummary(services, acme.context, { tz: 'UTC' });
    expect(dayEntries.map(({ spent }) => spent)).toEqual([clock9to('2026-01-05T09:10:00.000Z')]);
  });

  test('an entry that a restored backup still has running ends where the next one starts', () => {
    const { services, makeWorkspace, clock } = setUpDay();
    const { context } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const first = startTimer(services, context.id, { ticketKey: 'WEB-1' });
    if (!first.ok) throw new Error(first.problem.message);
    const running = context.timeEntries.find(first.value.timer.entryId);
    clock.advance(60_000);
    startTimer(services, context.id, { ticketKey: 'WEB-2' });
    if (running) context.timeEntries.save(running);

    clock.advance(60_000);
    const summary = listTimeSummary(services, context, { tz: 'UTC' });
    expect(summary.running?.ticketKey).toBe('WEB-2');
    expect(summary.dayEntries.map(({ spent }) => spent)).toEqual([
      { kind: 'clock', startedAt: '2026-01-05T09:01:00.000Z', endedAt: null },
      clock9to('2026-01-05T09:01:00.000Z'),
    ]);
  });

  test('the entries shown are those of the chosen day and its week', () => {
    const { services, makeWorkspace } = setUpDay();
    const { context } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const add = (ticketKey: string, startedAt: string, endedAt: string) =>
      addTimeEntry(context, {
        entryId: newId(),
        ticketKey,
        spent: { kind: 'clock', startedAt, endedAt },
      });
    add('WEB-1', '2026-01-04T10:00:00.000Z', '2026-01-04T11:00:00.000Z');
    add('WEB-2', '2026-01-05T23:30:00.000Z', '2026-01-06T00:30:00.000Z');
    add('WEB-3', '2026-01-07T10:00:00.000Z', '2026-01-07T11:00:00.000Z');
    const on = (date: string) => {
      const { dayEntries, weekEntries } = listTimeSummary(services, context, { tz: 'UTC', date });
      return [dayEntries, weekEntries].map((list) => list.map(({ ticketKey }) => ticketKey));
    };
    expect(on('2026-01-04')).toEqual([['WEB-1'], ['WEB-1']]);
    expect(on('2026-01-05')).toEqual([['WEB-2'], ['WEB-3', 'WEB-2']]);
    expect(on('2026-01-06')).toEqual([['WEB-2'], ['WEB-3', 'WEB-2']]);
  });

  test('adding, editing, and deleting time entries keeps totals consistent', () => {
    const { services, makeWorkspace } = setUpDay();
    const acme = makeWorkspace('Acme', 'https://acme.atlassian.net');

    const added = addTimeEntry(acme.context, {
      entryId: newId(),
      ticketKey: 'WEB-5',
      spent: clock9to('2026-01-05T10:30:00.000Z'),
      comment: 'Pair programming',
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    const changed = changeTimeEntry(services.runningTimer, acme.context, added.value.id, {
      spent: clock9to('2026-01-05T11:00:00.000Z'),
    });
    expect(changed.ok).toBe(true);

    const summary = listTimeSummary(services, acme.context, { tz: 'UTC', date: '2026-01-05' });
    expect(summary.dayTotals.totalSeconds).toBe(7_200);

    expect(removeTimeEntry(services.runningTimer, acme.context, added.value.id).ok).toBe(true);
    expect(acme.context.timeEntries.list()).toEqual([]);
  });
});

describe('Notes, Today, and All Workspaces read-only view (DY-6, DY-7, DY-8)', () => {
  test('Today shows what needs the user', () => {
    const { services, makeWorkspace, clock } = setUpDay();
    const acme = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const clear = readToday(services, acme.context, { tz: 'UTC' });
    expect(clear.needsYou.blockers).toEqual([]);
    expect(clear.needsYou.followUpsDue).toEqual([]);

    // Add an overdue follow-up, a blocker and a risk for later
    const due = addDayNote(acme.context, clock, {
      kind: 'waiting_on',
      text: 'API keys',
      person: 'Ana',
      followUpDate: '2026-01-05',
      ticketKey: 'WEB-2',
    });
    const blocker = addDayNote(acme.context, clock, {
      kind: 'blocker',
      text: 'Staging DB down',
      ticketKey: 'WEB-2',
    });
    addDayNote(acme.context, clock, {
      kind: 'risk',
      text: 'Migration lock',
      followUpDate: '2026-01-10',
    });
    if (!due.ok || !blocker.ok) throw new Error('expected notes');

    const full = readToday(services, acme.context, { tz: 'UTC' });
    expect(full.needsYou.followUpsDue.map((n) => n.id)).toEqual([due.value.id]);
    expect(full.needsYou.blockers.map((n) => n.id)).toEqual([blocker.value.id]);
    expect(full.openNotes).toHaveLength(3);

    // Resolve and delete notes
    expect(changeDayNote(acme.context, clock, due.value.id, { resolved: true }).ok).toBe(true);
    expect(listDayNotes(acme.context)).toHaveLength(2);
    expect(removeDayNote(acme.context, blocker.value.id).ok).toBe(true);
    expect(listDayNotes(acme.context)).toHaveLength(1);
  });

  test('All Workspaces Today view returns only counts and titles grouped by workspace (DY-8)', () => {
    const { services, makeWorkspace, clock } = setUpDay();
    const acme = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const side = makeWorkspace('Side', 'https://side.atlassian.net');
    addDayNote(acme.context, clock, { kind: 'blocker', text: 'Staging is down' });
    startTimer(services, side.workspace.id, { ticketKey: 'BOX-1' });

    const overview = readAllWorkspacesToday(services, { tz: 'UTC' });
    expect(overview.workspaces).toHaveLength(2);
    expect(overview.workspaces[0]).toMatchObject({
      workspaceName: 'Acme',
      counts: { needsYou: 1, blockers: 1, timerRunning: false },
      titles: {
        needsYou: ['Staging is down'],
        timerTicket: null,
      },
    });
    expect(overview.workspaces[1]).toMatchObject({
      workspaceName: 'Side',
      counts: { needsYou: 0, timerRunning: true },
      titles: {
        timerTicket: 'BOX-1',
      },
    });
  });
});
