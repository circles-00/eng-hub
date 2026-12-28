import { describe, expect, test } from 'bun:test';
import {
  addWorldTicket,
  createFakeClock,
  createFakeIssueTracker,
  createFakeRunningTimer,
  createFakeWorkspaceContexts,
  createFakeWorkspaces,
  createJiraWorld,
} from '@eng/testing';
import type { OpenForge } from '../ports/forge';
import type { OpenIssueTracker } from '../ports/issue-tracker';
import { checkConnection } from '../reviews/account';
import { saveConnection } from '../workspace/connections';
import { createWorkspace } from '../workspace/workspaces';
import { addDayNote, changeDayNote, listDayNotes, removeDayNote } from './notes';
import { listTickets, readTicket, transitionTicket } from './tickets';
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
import { sendWorklogs } from './worklogs';

const unusedForge: OpenForge = () => {
  throw new Error('Forge not expected');
};

function setup() {
  const clock = createFakeClock('2026-01-05T09:00:00.000Z');
  const workspaces = createFakeWorkspaces();
  const contexts = createFakeWorkspaceContexts(clock);
  const runningTimer = createFakeRunningTimer();
  const worlds = new Map<string, ReturnType<typeof createJiraWorld>>();

  const openIssueTracker: OpenIssueTracker = ({ address }) => {
    const world = worlds.get(address);
    if (!world) throw new Error(`No Jira world for ${address}`);
    return createFakeIssueTracker(world);
  };

  function makeWorkspace(name: string, siteUrl: string) {
    const created = createWorkspace({ workspaces, contexts }, { name, colour: 'cobalt' });
    if (!created.ok) throw new Error(created.problem.message);
    const context = contexts.open(created.value.id);
    const world = createJiraWorld({ siteUrl });
    worlds.set(siteUrl, world);
    const conn = saveConnection(context, {
      service: 'jira',
      label: `${name} Jira`,
      token: `jira-secret-${name}`,
      address: siteUrl,
      email: 'sam@acme.com',
    });
    if (!conn.ok) throw new Error(conn.problem.message);
    return { workspace: created.value, context, world, connection: conn.value };
  }

  return {
    clock,
    workspaces,
    contexts,
    runningTimer,
    openIssueTracker,
    makeWorkspace,
    services: { runningTimer, workspaces, contexts, clock, openIssueTracker },
  };
}

describe('Jira connections & tickets (DY-1, DY-2, SY-6, SY-7)', () => {
  test('verifies a Jira connection and lists/reads/transitions tickets with linked changes and audit', async () => {
    const { makeWorkspace, openIssueTracker, clock } = setup();
    const { context, world, connection } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const verified = await checkConnection(context, unusedForge, connection.id, openIssueTracker);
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

    const listed = await listTickets(context, openIssueTracker, clock);
    expect(listed.sources).toEqual([
      {
        connectionId: connection.id,
        label: 'Acme Jira',
        site: 'acme.atlassian.net',
        problem: null,
      },
    ]);
    expect(listed.tickets.map((ticket) => ticket.key)).toEqual(['WEB-101', 'WEB-102']);
    expect(listed.tickets[0]?.projectName).toBe('acme/web');

    const detail = await readTicket(context, openIssueTracker, clock, 'WEB-101');
    expect(detail.ok).toBe(true);
    if (!detail.ok) return;
    expect(detail.value.linkedChanges).toHaveLength(1);
    expect(detail.value.linkedChanges[0]?.id).toBe('chg-1');
    expect(detail.value.linkedAgents).toEqual([]);

    const moved = await transitionTicket(context, openIssueTracker, clock, 'WEB-101', '31');
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.value.status).toBe('In Review');

    const audit = context.audit.page({ size: 10 }).entries;
    expect(audit[0]).toMatchObject({
      action: 'ticket_status_changed',
      subject: 'WEB-101: In Progress to In Review on acme.atlassian.net',
    });
    expect(JSON.stringify(audit)).not.toContain('jira-secret');
  });

  test('failing Jira site affects only its source status and never throws (SY-7)', async () => {
    const { makeWorkspace, openIssueTracker, clock } = setup();
    const { context, world } = makeWorkspace('Acme', 'https://acme.atlassian.net');
    world.outage = 'down';
    const listed = await listTickets(context, openIssueTracker, clock);
    expect(listed.tickets).toEqual([]);
    expect(listed.sources[0]?.problem).toContain('acme.atlassian.net');
  });
});

describe('Global single running timer across workspaces (DY-3)', () => {
  test('starting a timer in workspace B stops workspace A timer, saves its end time, and notifies', () => {
    const { services, makeWorkspace, clock } = setup();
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
      entryId: first.value.timer.entryId,
      ticketKey: 'WEB-10',
      durationSeconds: 900,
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
    expect(stopped.stopped?.durationSeconds).toBe(60);
    expect(readRunningTimer(services)).toBeNull();
  });

  test('adding, editing, and deleting time entries keeps totals consistent', () => {
    const { services, makeWorkspace } = setup();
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

describe('Idempotent Jira worklog sync (DY-5, SY-6)', () => {
  test('never sends an entry twice, updates existing worklog on edit, and handles partial failures cleanly', async () => {
    const { services, makeWorkspace, openIssueTracker, clock } = setup();
    const acme = makeWorkspace('Acme', 'https://acme.atlassian.net');
    addWorldTicket(acme.world, { key: 'WEB-1', summary: 'First' });
    addWorldTicket(acme.world, { key: 'WEB-2', summary: 'Second' });

    const e1 = addTimeEntry(acme.context, {
      ticketKey: 'WEB-1',
      startedAt: '2026-01-05T09:00:00.000Z',
      endedAt: '2026-01-05T10:00:00.000Z',
      comment: 'Work on WEB-1',
    });
    const e2 = addTimeEntry(acme.context, {
      ticketKey: 'WEB-2',
      startedAt: '2026-01-05T10:00:00.000Z',
      endedAt: '2026-01-05T10:30:00.000Z',
      comment: 'Work on WEB-2',
    });
    if (!e1.ok || !e2.ok) throw new Error('expected entries');

    // Simulate partial failure: WEB-1 succeeds, WEB-2 fails with 503.
    acme.world.failWorklogForKey = 'WEB-2';
    const firstSend = await sendWorklogs(acme.context, openIssueTracker, clock, {
      entryIds: [e1.value.id, e2.value.id],
    });
    expect(firstSend.ok).toBe(true);
    if (!firstSend.ok) return;
    expect(firstSend.value.results).toEqual([
      {
        entryId: e1.value.id,
        ticketKey: 'WEB-1',
        outcome: 'created',
        worklogId: expect.any(String),
        problem: null,
      },
      {
        entryId: e2.value.id,
        ticketKey: 'WEB-2',
        outcome: 'failed',
        worklogId: null,
        problem: expect.stringContaining('503'),
      },
    ]);
    const worklogId1 = firstSend.value.results[0]?.worklogId ?? null;
    expect(worklogId1).not.toBeNull();

    // Retrying with BOTH IDs skips WEB-1 (no duplicate!) and creates WEB-2 now that Jira recovered.
    acme.world.failWorklogForKey = undefined;
    const retry = await sendWorklogs(acme.context, openIssueTracker, clock, {
      entryIds: [e1.value.id, e2.value.id],
    });
    expect(retry.ok).toBe(true);
    if (!retry.ok) return;
    expect(retry.value.results[0]).toMatchObject({
      entryId: e1.value.id,
      outcome: 'skipped',
      worklogId: worklogId1,
    });
    expect(retry.value.results[1]).toMatchObject({
      entryId: e2.value.id,
      outcome: 'created',
    });
    expect(acme.world.tickets.get('WEB-1')?.worklogs).toHaveLength(1);
    expect(acme.world.tickets.get('WEB-2')?.worklogs).toHaveLength(1);

    // Editing WEB-1 marks it modified and resending updates the SAME Jira worklog (no second one!).
    const edited = changeTimeEntry(services.runningTimer, acme.context, e1.value.id, {
      endedAt: '2026-01-05T10:30:00.000Z',
      comment: 'Extended work on WEB-1',
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.value.syncStatus).toBe('modified');

    const resent = await sendWorklogs(acme.context, openIssueTracker, clock, {
      entryIds: [e1.value.id],
    });
    expect(resent.ok).toBe(true);
    if (!resent.ok) return;
    expect(resent.value.results).toEqual([
      {
        entryId: e1.value.id,
        ticketKey: 'WEB-1',
        outcome: 'updated',
        worklogId: worklogId1,
        problem: null,
      },
    ]);
    expect(acme.world.tickets.get('WEB-1')?.worklogs).toHaveLength(1);
    expect(acme.world.tickets.get('WEB-1')?.worklogs[0]?.timeSpentSeconds).toBe(5_400);

    const audit = acme.context.audit.page({ size: 20 }).entries;
    expect(audit.map((item) => item.action)).toContain('worklog_sent');
    expect(audit.map((item) => item.action)).toContain('worklog_updated');
    expect(audit.map((item) => item.action)).toContain('worklog_not_sent');
    expect(JSON.stringify(audit)).not.toContain('jira-secret');
  });
});

describe('Notes, Today, and All Workspaces read-only view (DY-6, DY-7, DY-8)', () => {
  test('Today orders needs-you, timer, in-progress tickets, and offers nextTicket when clear', async () => {
    const { services, makeWorkspace, clock } = setup();
    const acme = makeWorkspace('Acme', 'https://acme.atlassian.net');
    addWorldTicket(acme.world, {
      key: 'WEB-1',
      summary: 'Next up task',
      status: 'To Do',
      statusCategory: 'todo',
    });

    // Clear Today offers nextTicket
    const clear = await readToday(services, acme.context, { tz: 'UTC' });
    expect(clear.needsYou.blockers).toEqual([]);
    expect(clear.needsYou.followUpsDue).toEqual([]);
    expect(clear.ticketsInProgress).toEqual([]);
    expect(clear.nextTicket?.key).toBe('WEB-1');

    // Add an overdue follow-up, a blocker, a future waiting-on, and an in-progress ticket
    addWorldTicket(acme.world, {
      key: 'WEB-2',
      summary: 'Active feature',
      status: 'In Progress',
      statusCategory: 'in_progress',
    });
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

    const full = await readToday(services, acme.context, { tz: 'UTC' });
    expect(full.needsYou.followUpsDue.map((n) => n.id)).toEqual([due.value.id]);
    expect(full.needsYou.blockers.map((n) => n.id)).toEqual([blocker.value.id]);
    expect(full.ticketsInProgress.map((t) => t.key)).toEqual(['WEB-2']);
    expect(full.nextTicket).toBeNull();
    expect(full.openNotes).toHaveLength(3);

    // Resolve and delete notes
    expect(changeDayNote(acme.context, clock, due.value.id, { resolved: true }).ok).toBe(true);
    expect(listDayNotes(acme.context)).toHaveLength(2);
    expect(removeDayNote(acme.context, blocker.value.id).ok).toBe(true);
    expect(listDayNotes(acme.context)).toHaveLength(1);
  });

  test('All Workspaces Today view returns only counts and titles grouped by workspace (DY-8)', async () => {
    const { services, makeWorkspace, clock } = setup();
    const acme = makeWorkspace('Acme', 'https://acme.atlassian.net');
    const side = makeWorkspace('Side', 'https://side.atlassian.net');
    addWorldTicket(acme.world, {
      key: 'WEB-1',
      summary: 'Acme active ticket',
      status: 'In Progress',
      statusCategory: 'in_progress',
    });
    addWorldTicket(side.world, {
      key: 'BOX-1',
      summary: 'Side active ticket',
      status: 'In Progress',
      statusCategory: 'in_progress',
    });
    addDayNote(acme.context, clock, { kind: 'blocker', text: 'Staging is down' });
    startTimer(services, side.workspace.id, { ticketKey: 'BOX-1' });

    const overview = await readAllWorkspacesToday(services, { tz: 'UTC' });
    expect(overview.workspaces).toHaveLength(2);
    expect(overview.workspaces[0]).toMatchObject({
      workspaceName: 'Acme',
      counts: { needsYou: 1, blockers: 1, inProgressTickets: 1, timerRunning: false },
      titles: {
        needsYou: ['Staging is down'],
        inProgressTickets: ['WEB-1: Acme active ticket'],
        timerTicket: null,
      },
    });
    expect(overview.workspaces[1]).toMatchObject({
      workspaceName: 'Side',
      counts: { needsYou: 0, inProgressTickets: 1, timerRunning: true },
      titles: {
        inProgressTickets: ['BOX-1: Side active ticket'],
        timerTicket: 'BOX-1',
      },
    });
  });
});
