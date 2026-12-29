import { describe, expect, it } from 'bun:test';
import type { RedmineIssueRef } from '@eng/contracts';
import {
  createFakeClock,
  createFakeRunningTimer,
  createFakeWorkspaceContexts,
  createFakeWorkspaces,
} from '@eng/testing';
import type { OpenRedmine, RedmineTimeEntryRecord } from '../ports/redmine';
import { saveConnection } from '../workspace/connections';
import { draftTimeEntries } from './draft-time';
import {
  executeRedminePull,
  executeRedminePush,
  extractJiraKeyFromSubject,
  formatRedmineSubject,
  matchesJiraKeyInSubject,
  pickBestMatchingIssue,
  planRedminePull,
  planRedminePush,
  saveRedmineSettings,
} from './redmine';
import { addTimeEntry, changeTimeEntry, listTimeSummary, removeTimeEntry } from './timer';

function setupFakeRedmine(
  initial: { issues?: RedmineIssueRef[]; timeEntries?: RedmineTimeEntryRecord[] } = {},
) {
  const issues: RedmineIssueRef[] = [...(initial.issues ?? [])];
  const timeEntries: RedmineTimeEntryRecord[] = [...(initial.timeEntries ?? [])];
  let nextIssueId = 300;
  let nextTimeEntryId = 2000;

  const openRedmine: OpenRedmine = ({ address }) => ({
    async whoAmI() {
      return { ok: true, value: { id: 11, login: 'nikola', displayName: 'Nikola' } };
    },
    async listProjects() {
      return { ok: true, value: [{ id: 1, name: 'Cogniveil', identifier: 'cogniveil' }] };
    },
    async listTrackers() {
      return {
        ok: true,
        value: [
          { id: 1, name: 'Bug' },
          { id: 2, name: 'Feature' },
        ],
      };
    },
    async listActivities() {
      return {
        ok: true,
        value: [
          { id: 9, name: 'Development', isDefault: false },
          { id: 10, name: 'Meeting', isDefault: false },
        ],
      };
    },
    async findIssuesBySubject(query) {
      return {
        ok: true,
        value: issues.filter((i) => i.subject.toLowerCase().includes(query.toLowerCase())),
      };
    },
    async readIssue(issueId) {
      const found = issues.find((i) => i.id === issueId);
      return found
        ? { ok: true, value: found }
        : { ok: false, problem: { kind: 'not_found', message: 'Not found' } };
    },
    async createIssue(input) {
      const id = nextIssueId++;
      const created: RedmineIssueRef = {
        id,
        subject: input.subject,
        url: `${address}/issues/${id}`,
        projectId: input.projectId,
        projectName: 'Cogniveil',
        status: 'New',
        isClosed: false,
      };
      issues.push(created);
      return { ok: true, value: created };
    },
    async listMyTimeEntries(query) {
      const filtered = timeEntries.filter((te) => {
        if (query?.from && te.spentOn < query.from) return false;
        if (query?.to && te.spentOn > query.to) return false;
        return true;
      });
      return { ok: true, value: filtered };
    },
    async createTimeEntry(input) {
      const record: RedmineTimeEntryRecord = {
        id: nextTimeEntryId++,
        projectId: 1,
        projectName: 'Cogniveil',
        issueId: input.issueId,
        activityId: input.activityId,
        activityName: input.activityId === 10 ? 'Meeting' : 'Development',
        hours: input.hours,
        comments: input.comments ?? '',
        spentOn: input.spentOn,
      };
      timeEntries.push(record);
      return { ok: true, value: record };
    },
  });

  return { openRedmine, issues, timeEntries };
}

describe('Redmine cross-referencing helpers', () => {
  it('matches Jira keys with strict boundaries and never confuses prefix keys', () => {
    expect(matchesJiraKeyInSubject('COG-258 - Fix login', 'COG-258')).toBe(true);
    expect(matchesJiraKeyInSubject('COG-2583 - Other issue', 'COG-258')).toBe(false);
    expect(matchesJiraKeyInSubject('XCOG-258 - Not same prefix', 'COG-258')).toBe(false);
    expect(extractJiraKeyFromSubject('COG-2583 - [v3] Something')).toBe('COG-2583');
    expect(extractJiraKeyFromSubject('Meetings (Daily, Weekly)')).toBeNull();
    expect(formatRedmineSubject('COG-2583', 'Fix bug')).toBe('COG-2583 - Fix bug');
    expect(formatRedmineSubject('COG-2583', 'COG-2583 - Fix bug')).toBe('COG-2583 - Fix bug');
  });

  it('prefers open issues over closed issues when picking the best match', () => {
    const closed: RedmineIssueRef = {
      id: 290,
      subject: 'COG-258 - Old closed',
      url: 'https://r/issues/290',
      projectId: 1,
      projectName: 'P',
      status: 'Closed',
      isClosed: true,
    };
    const open: RedmineIssueRef = {
      id: 280,
      subject: 'COG-258 - Active',
      url: 'https://r/issues/280',
      projectId: 1,
      projectName: 'P',
      status: 'New',
      isClosed: false,
    };
    const wrong: RedmineIssueRef = {
      id: 295,
      subject: 'COG-2583 - Prefix trap',
      url: 'https://r/issues/295',
      projectId: 1,
      projectName: 'P',
      status: 'New',
      isClosed: false,
    };
    expect(pickBestMatchingIssue([closed, wrong, open], 'COG-258')?.id).toBe(280);
  });
});

describe('Redmine push, pull and immutability', () => {
  it('plans and executes batch push, creates missing issues, prevents duplicates and locks synced entries', async () => {
    const clock = createFakeClock('2026-12-29T12:00:00Z');
    const contexts = createFakeWorkspaceContexts(clock);
    const workspace = contexts.create('ws1');
    const runningTimer = createFakeRunningTimer();
    const workspaces = createFakeWorkspaces();

    const savedConn = saveConnection(workspace, {
      service: 'redmine',
      label: 'Company Redmine',
      address: 'https://redmine.example.com',
      token: 'api-key',
    });
    expect(savedConn.ok).toBe(true);
    if (!savedConn.ok) return;
    const connectionId = savedConn.value.id;

    const existingIssue: RedmineIssueRef = {
      id: 287,
      subject: 'COG-2583 - Existing issue',
      url: 'https://redmine.example.com/issues/287',
      projectId: 1,
      projectName: 'Cogniveil',
      status: 'New',
      isClosed: false,
    };
    const fake = setupFakeRedmine({
      issues: [existingIssue],
      timeEntries: [
        {
          id: 1685,
          projectId: 1,
          projectName: 'Cogniveil',
          issueId: 287,
          activityId: 9,
          activityName: 'Development',
          hours: 0.5,
          comments: 'Already in Redmine',
          spentOn: '2026-12-29',
        },
      ],
    });

    const e1 = addTimeEntry(workspace, {
      entryId: 'entry000000001',
      ticketKey: 'COG-2583',
      ticketSummary: 'Existing issue',
      spent: { kind: 'day', day: '2026-12-29', seconds: 3600 },
      comment: 'Fix COG-2583',
    });
    const e2 = addTimeEntry(workspace, {
      entryId: 'entry000000002',
      ticketKey: 'COG-9999',
      ticketSummary: 'Brand new task',
      spent: { kind: 'day', day: '2026-12-29', seconds: 1800 },
      comment: 'Development on COG-9999',
    });
    expect(e1.ok && e2.ok).toBe(true);

    const services = { openRedmine: fake.openRedmine, clock };
    const plan = await planRedminePush(workspace, services, connectionId, {
      scope: 'day',
      date: '2026-12-29',
      tz: 'UTC',
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    expect(plan.value.issuesToCreate.map((i) => i.ticketKey)).toEqual(['COG-9999']);
    expect(plan.value.issuesToCreate[0]?.subject).toBe('COG-9999 - Brand new task');
    expect(plan.value.entriesToPush.length).toBe(2);
    const existingRow = plan.value.entriesToPush.find((e) => e.ticketKey === 'COG-2583');
    expect(existingRow?.redmineIssueId).toBe(287);
    expect(existingRow?.existingRedmineHoursOnDay).toBe(0.5);
    // Remote has 1 unpulled entry (#1685) on 2026-12-29 -> push must be blocked until pulled!
    expect(plan.value.unpulledRemoteCount).toBe(1);
    expect(plan.value.unpulledRemoteDates).toEqual(['2026-12-29']);

    const blockedPush = await executeRedminePush(workspace, services, connectionId, {
      issuesToCreate: [],
      entriesToPush: plan.value.entriesToPush.map((e) => ({
        entryId: e.entryId,
        spentOn: e.spentOn,
        hours: e.hours,
        activityId: e.activityId ?? 9,
        comment: e.comment,
      })),
    });
    expect(blockedPush.ok).toBe(false);
    if (!blockedPush.ok) expect(blockedPush.problem.code).toBe('conflict');

    // Pull first: #1685 (0.5h on COG-2583) matches local unsynced entry000000001 and overrides it in place!
    const initialPullPlan = await planRedminePull(workspace, services, connectionId, {
      scope: 'day',
      date: '2026-12-29',
      tz: 'UTC',
    });
    expect(initialPullPlan.ok).toBe(true);
    if (!initialPullPlan.ok) return;
    expect(initialPullPlan.value.entriesToImport.length).toBe(1);
    expect(initialPullPlan.value.entriesToImport[0]?.matchedLocalEntryId).toBe('entry000000001');
    // entry000000002 (30m) has no matching remote entry, so it stays untouched locally!
    expect(initialPullPlan.value.untouchedLocalCount).toBe(1);
    expect(initialPullPlan.value.untouchedLocalSeconds).toBe(1800);

    const initialPullExec = executeRedminePull(
      workspace,
      clock,
      connectionId,
      initialPullPlan.value.entriesToImport.flatMap((e) =>
        e.issueId && e.issueUrl
          ? [
              {
                redmineTimeEntryId: e.redmineTimeEntryId,
                issueId: e.issueId,
                issueUrl: e.issueUrl,
                ticketKey: e.ticketKey,
                ticketSummary: e.ticketSummary,
                spentOn: e.spentOn,
                seconds: e.seconds,
                comments: e.comments,
                matchedLocalEntryId: e.matchedLocalEntryId,
              },
            ]
          : [],
      ),
    );
    expect(initialPullExec).toEqual({
      ok: true,
      value: { importedCount: 0, linkedCount: 1, skippedCount: 0 },
    });
    // Zero duplicates: still only 2 entries total in workspace!
    expect(workspace.timeEntries.list().length).toBe(2);

    // Now push plan has 0 unpulled remote entries and only the remaining unsynced entry (entry000000002)!
    const readyPlan = await planRedminePush(workspace, services, connectionId, {
      scope: 'day',
      date: '2026-12-29',
      tz: 'UTC',
    });
    expect(readyPlan.ok).toBe(true);
    if (!readyPlan.ok) return;
    expect(readyPlan.value.unpulledRemoteCount).toBe(0);
    expect(readyPlan.value.entriesToPush.map((e) => e.entryId)).toEqual(['entry000000002']);

    const exec = await executeRedminePush(workspace, services, connectionId, {
      issuesToCreate: [
        {
          ticketKey: 'COG-9999',
          subject: 'COG-9999 - Brand new task',
          projectId: 1,
          trackerId: 2,
          assignToMe: true,
        },
      ],
      entriesToPush: readyPlan.value.entriesToPush.map((e) => ({
        entryId: e.entryId,
        spentOn: e.spentOn,
        hours: e.hours,
        activityId: e.activityId ?? 9,
        comment: e.comment,
      })),
    });
    expect(exec.ok).toBe(true);
    if (!exec.ok) return;
    expect(exec.value.createdIssues.length).toBe(1);
    expect(exec.value.pushedEntryIds).toEqual(['entry000000002']);
    expect(exec.value.failed).toEqual([]);

    // Re-running execute skips already-synced entries (no duplicates!).
    const secondExec = await executeRedminePush(workspace, services, connectionId, {
      issuesToCreate: [],
      entriesToPush: [
        { entryId: 'entry000000002', spentOn: '2026-12-29', hours: 0.5, activityId: 9 },
      ],
    });
    expect(secondExec.ok && secondExec.value.skippedEntryIds).toEqual(['entry000000002']);
    expect(secondExec.ok && secondExec.value.pushedEntryIds).toEqual([]);

    // Immutability: synced entries cannot be edited or deleted!
    const edited = changeTimeEntry(runningTimer, workspace, 'entry000000001', {
      comment: 'Attempted edit',
    });
    expect(edited.ok).toBe(false);
    if (!edited.ok) expect(edited.problem.code).toBe('conflict');

    const removed = removeTimeEntry(runningTimer, workspace, 'entry000000001');
    expect(removed.ok).toBe(false);
    if (!removed.ok) expect(removed.problem.code).toBe('conflict');

    // Unsynced list is now empty; month total is 0.5h (1800s from #1685) + 0.5h (1800s from entry000000002) = 3600s!
    const summary = listTimeSummary({ runningTimer, workspaces, contexts, clock }, workspace, {
      tz: 'UTC',
      date: '2026-12-29',
    });
    expect(summary.unsyncedEntries).toEqual([]);
    expect(summary.unsyncedSeconds).toBe(0);
    expect(summary.month).toBe('2026-12');
    expect(summary.monthTotalSeconds).toBe(3600);

    // Subsequent pull sees both entries are already synced and leaves them untouched!
    const pullPlan = await planRedminePull(workspace, services, connectionId, {
      scope: 'day',
      date: '2026-12-29',
      tz: 'UTC',
    });
    expect(pullPlan.ok).toBe(true);
    if (!pullPlan.ok) return;
    expect(pullPlan.value.alreadySyncedCount).toBe(2);
    expect(pullPlan.value.entriesToImport).toEqual([]);
  });

  it('drafts time logs from calendar meetings, agent work, and PR evidence with smart weighting', async () => {
    const clock = createFakeClock('2026-12-29T15:00:00Z');
    const contexts = createFakeWorkspaceContexts(clock);
    const workspace = contexts.create('ws2');

    const conn = saveConnection(workspace, {
      service: 'redmine',
      label: 'Redmine',
      address: 'https://redmine.example.com',
      token: 'k',
    });
    expect(conn.ok).toBe(true);
    if (conn.ok) {
      saveRedmineSettings(workspace, conn.value.id, {
        meetingsIssueId: 271,
        dailyTargetHours: 4,
      });
    }

    // Past workday Mon, Dec 28: Daily meeting (30m) + main agent work on COG-2583 + small PR update on COG-2537 (15m).
    workspace.calendarEvents.save({
      id: 'ev1',
      calendarId: 'cal1',
      calendarLabel: 'Work',
      provider: 'ics',
      title: 'Daily',
      startAt: '2026-12-28T09:00:00Z',
      endAt: '2026-12-28T09:30:00Z',
      allDay: false,
      location: null,
      meetingUrl: null,
      organizer: null,
      status: 'confirmed',
    });
    workspace.changes.save({
      id: 'ch1',
      connectionId: 'gh1',
      listed: {
        repository: 'org/repo',
        number: 42,
        title: 'COG-2537 fix routine trigger',
        author: 'nikola',
        url: 'https://github.com/org/repo/pull/42',
        createdAt: '2026-12-28T10:00:00Z',
        updatedAt: '2026-12-28T11:00:00Z',
        draft: false,
        sourceBranch: 'fix/COG-2537',
        targetBranch: 'main',
        headCommit: 'abc',
        fromFork: false,
        size: null,
        checks: 'passed',
        conflicts: false,
        changesRequested: [],
        approvals: { by: [], enough: false },
        mine: true,
        request: null,
        reviewed: { commit: null },
      },
      hidden: null,
      looked: null,
      reviewedCommit: null,
    });
    workspace.agents.save({
      id: 'ag1',
      title: 'Work on COG-2583',
      prompt: 'Fix waiting run',
      permissions: 'manual',
      source: { kind: 'ticket', ticketKey: 'COG-2583', connectionId: null },
      machineId: 'm1',
      device: 'laptop',
      repository: 'org/repo',
      checkout: '/repo',
      worktree: null,
      work: null,
      tool: 'claude',
      model: null,
      conversation: null,
      startedEarlier: false,
      phase: 'stopped',
      step: null,
      problem: null,
      seen: null,
      startedAt: '2026-12-28T10:00:00Z',
      changedAt: '2026-12-28T12:00:00Z',
      unread: false,
    });

    const drafted = await draftTimeEntries(
      workspace,
      { clock },
      { from: '2026-12-28', to: '2026-12-28', tz: 'UTC' },
    );
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) return;
    expect(drafted.value.rows.length).toBe(3);
    expect(drafted.value.rows[0]?.ticketKey).toBe('RM-271');
    expect(drafted.value.rows[0]?.seconds).toBe(1800); // 30m Daily
    const prRow = drafted.value.rows.find((r) => r.ticketKey === 'COG-2537');
    const devRow = drafted.value.rows.find((r) => r.ticketKey === 'COG-2583');
    expect(prRow?.seconds).toBe(900); // 15m small PR/merge task
    expect(prRow?.comment).toBe('Merge develop and send COG-2537 to PR review');
    expect(devRow?.seconds).toBe(11700); // 3h 15m main dev task -> total 4h!
  });
});
