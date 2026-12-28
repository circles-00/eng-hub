import { describe, expect, test } from 'bun:test';
import { addWorldTicket, setUpDay } from '@eng/testing';
import type { OpenForge } from '../ports/forge';
import { checkConnection } from '../reviews/account';
import { addDayNote, changeDayNote, listDayNotes, removeDayNote } from './notes';
import { listTickets, readTicket, readTicketRecord, transitionTicket } from './tickets';
import {
  addTimeEntry,
  changeTimeEntry,
  listTimeSummary,
  readRunningTimer,
  removeTimeEntry,
  startTimer,
  stopRunningTimer,
} from './timer';
import { readAllWorkspacesToday, readToday } from './today';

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
        size: { files: 2, additions: 40, deletions: 5 },
        checks: 'passed',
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
    expect(acmeEntry?.endedAt).toBe('2026-01-05T09:15:00.000Z');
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
    expect(dayEntries.map(({ endedAt }) => endedAt)).toEqual(['2026-01-05T09:10:00.000Z']);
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
    expect(summary.dayEntries.map(({ endedAt }) => endedAt)).toEqual([
      null,
      '2026-01-05T09:01:00.000Z',
    ]);
  });

  test('the entries shown are those of the chosen day and its week', () => {
    const { services, makeWorkspace } = setUpDay();
    const { context } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const add = (ticketKey: string, startedAt: string, endedAt: string) =>
      addTimeEntry(context, { ticketKey, startedAt, endedAt });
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
      ticketKey: 'WEB-5',
      startedAt: '2026-01-05T09:00:00.000Z',
      endedAt: '2026-01-05T10:30:00.000Z',
      comment: 'Pair programming',
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;

    const changed = changeTimeEntry(services.runningTimer, acme.context, added.value.id, {
      endedAt: '2026-01-05T11:00:00.000Z',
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
