import { describe, expect, test } from 'bun:test';
import {
  addWorldTicket,
  createFakeAgentRuntime,
  createFakeClock,
  createFakeIssueTracker,
  createFakeMachines,
  createFakeReviewTools,
  createFakeRunningTimer,
  createFakeWorkspaceContexts,
  createFakeWorkspaces,
  createJiraWorld,
} from '@eng/testing';
import type { ForgeChange } from './index';
import {
  addCalendar,
  createAgents,
  currentLibrary,
  listCalendars,
  parseIcsEvents,
  proposeAgent,
  readAgentDefaults,
  readToday,
  readToolUsage,
  refreshToolUsage,
  removeCalendar,
  saveAgentDefaults,
  saveToolUsageSettings,
  sharedLibrary,
} from './index';

describe('parseIcsEvents and calendar sync', () => {
  test('parses Outlook Windows TZID, recurring RRULE with EXDATE, and Teams join links', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Microsoft Corporation//Outlook 16.0 MIMEDIR//EN',
      'BEGIN:VEVENT',
      'UID:standup-1',
      'SUMMARY:Engineering Standup',
      'DTSTART;TZID="W. Europe Standard Time":20261228T093000',
      'DTEND;TZID="W. Europe Standard Time":20261228T094500',
      'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
      'EXDATE;TZID="W. Europe Standard Time":20261230T093000',
      'DESCRIPTION:Join here:\\nhttps://teams.microsoft.com/l/meetup-join/19%3ameeting_abc123/0?context=xyz',
      'ORGANIZER;CN="Ana Novak":mailto:ana@acme.com',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const events = parseIcsEvents({
      icsText: ics,
      calendarId: 'cal-1',
      calendarLabel: 'Work Outlook',
      provider: 'outlook',
      windowStartMs: Date.parse('2026-12-29T00:00:00Z'),
      windowEndMs: Date.parse('2026-12-31T23:59:59Z'),
    });

    // Dec 29 (Tue) and Dec 31 (Thu); Dec 30 (Wed) is excluded via EXDATE.
    expect(events.map((e) => e.startAt)).toEqual([
      '2026-12-29T08:30:00.000Z',
      '2026-12-31T08:30:00.000Z',
    ]);
    expect(events[0]).toMatchObject({
      title: 'Engineering Standup',
      organizer: 'Ana Novak',
      meetingUrl: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc123/0?context=xyz',
    });
  });

  test('encrypts calendar feed URLs in SecretStore, blocks local SSRF addresses, and populates Today schedule', async () => {
    const clock = createFakeClock('2026-12-29T08:00:00.000Z');
    const contexts = createFakeWorkspaceContexts(clock);
    const workspace = contexts.create('acme');

    const ssrf = await addCalendar(
      workspace,
      { clock },
      {
        provider: 'ics',
        label: 'Internal',
        url: 'https://127.0.0.1/private.ics',
      },
    );
    expect(ssrf.ok).toBe(false);

    const secretFeedUrl =
      'https://outlook.office365.com/owa/calendar/secret-token-999/reachcalendar.ics';
    const added = await addCalendar(
      workspace,
      {
        clock,
        fetchCalendar: async ({ url }) => {
          expect(url).toBe(secretFeedUrl);
          return {
            ok: true,
            text: [
              'BEGIN:VCALENDAR',
              'BEGIN:VEVENT',
              'UID:arch-review',
              'SUMMARY:Architecture Sync',
              'DTSTART:20261229T100000Z',
              'DTEND:20261229T110000Z',
              'LOCATION:https://meet.google.com/abc-defg-hij',
              'END:VEVENT',
              'END:VCALENDAR',
            ].join('\n'),
          };
        },
      },
      {
        provider: 'outlook',
        label: 'Outlook',
        url: secretFeedUrl,
      },
    );

    expect(added.ok).toBe(true);
    if (!added.ok) return;
    // Public record holds host only, never the secret token path.
    expect(added.value.host).toBe('outlook.office365.com');
    expect(JSON.stringify(listCalendars(workspace))).not.toContain('secret-token-999');

    const today = readToday(
      {
        clock,
        contexts,
        workspaces: createFakeWorkspaces(),
        runningTimer: createFakeRunningTimer(),
        listAgents: () => [],
        listQuestions: () => [],
      },
      workspace,
      { tz: 'UTC' },
    );

    expect(today.schedule.calendarsCount).toBe(1);
    expect(today.schedule.events).toHaveLength(1);
    expect(today.schedule.events[0]).toMatchObject({
      title: 'Architecture Sync',
      meetingUrl: 'https://meet.google.com/abc-defg-hij',
    });

    removeCalendar(workspace, added.value.id);
    expect(listCalendars(workspace)).toEqual([]);
  });
});

describe('agent defaults, modes, prompts, and standalone directory start', () => {
  test('defaults to directory mode and commit_only, builds Work vs Plan prompts, and starts directory agents', async () => {
    const clock = createFakeClock('2026-12-29T09:00:00.000Z');
    const contexts = createFakeWorkspaceContexts(clock);
    const workspace = contexts.create('acme');

    // Directory is always the default locationMode.
    expect(readAgentDefaults(workspace)).toMatchObject({
      locationMode: 'directory',
      workMode: 'work',
      prPolicy: 'commit_only',
    });

    const saved = saveAgentDefaults(workspace, {
      locationMode: 'directory',
      defaultDirectory: '~/CodingProjects/cogniveil',
      defaultWorktree: false,
      workMode: 'work',
      prPolicy: 'pr_on_approve',
      tool: 'agy',
      choices: {
        agy: { model: 'gemini-4-neon-low', permissions: 'acceptEdits' },
      },
    });
    expect(saved.ok).toBe(true);

    const jiraWorld = createJiraWorld({ siteUrl: 'https://cog.atlassian.net' });
    addWorldTicket(jiraWorld, {
      key: 'COG-2570',
      summary: 'Add role-based export guard',
      description: 'Ensure non-admins cannot export audit trails.',
    });
    const tracker = createFakeIssueTracker(jiraWorld);
    workspace.connections.add({
      id: 'jira-1',
      service: 'jira',
      label: 'Cogniveil Jira',
      address: 'https://cog.atlassian.net',
      email: 'dev@cog.io',
      lastCheck: null,
    });
    workspace.secrets.save('jira-1', 'jira-tok');

    const proposalServices = {
      clock,
      contexts,
      workspaces: createFakeWorkspaces(),
      runningTimer: createFakeRunningTimer(),
      listAgents: () => [],
      listQuestions: () => [],
      openForge: () => {
        throw new Error('unused');
      },
      openIssueTracker: () => tracker,
    };

    const workProposal = await proposeAgent(
      workspace,
      proposalServices,
      { kind: 'ticket', ticketKey: 'COG-2570', connectionId: 'jira-1' },
      { workMode: 'work', prPolicy: 'commit_only' },
    );
    expect(workProposal.ok).toBe(true);
    if (workProposal.ok) {
      expect(workProposal.value.prompt).toContain('AGENTS.md');
      expect(workProposal.value.prompt).toContain('remove unnecessary or redundant code comments');
      expect(workProposal.value.prompt).toContain(
        'Do not push and do not open a pull or merge request',
      );
    }

    const planProposal = await proposeAgent(
      workspace,
      proposalServices,
      { kind: 'ticket', ticketKey: 'COG-2570', connectionId: 'jira-1' },
      { workMode: 'plan' },
    );
    expect(planProposal.ok).toBe(true);
    if (planProposal.ok) {
      expect(planProposal.value.prompt).toContain('Analyse and plan COG-2570');
      expect(planProposal.value.prompt).toContain('Do not edit files or commit anything yet');
      expect(planProposal.value.prompt).toContain('concise and high-signal');
    }

    // Start an agent in a standalone directory without any projectId!
    const { machines } = createFakeMachines();
    const fakeRuntime = createFakeAgentRuntime();
    workspace.machines.save({
      id: 'm1',
      device: 'hub',
      system: 'linux',
      login: null,
      ownClaude: false,
      check: null,
      library: null,
    });
    const shared = sharedLibrary(contexts.create('shared').library);
    const agents = createAgents({
      clock,
      machines,
      isOnline: () => true,
      runtime: fakeRuntime.runtime,
      shared,
      currentLibrary: (ws, project) => currentLibrary(ws, shared, project),
      otherWorkspaces: () => [],
      publish: () => {},
      onError: () => {},
      toolsAddress: () => null,
    });

    const started = agents.start(workspace, {
      source: { kind: 'ticket', ticketKey: 'COG-2570', connectionId: 'jira-1' },
      projectId: null,
      directory: '~/CodingProjects/cogniveil',
      machineId: 'm1',
      worktree: false,
      tool: 'claude',
      model: 'sonnet',
      permissions: 'manual',
      prompt: 'Analyse COG-2570',
    });
    expect(started.ok).toBe(true);
    if (started.ok) {
      while (!fakeRuntime.isRunning(started.value.id)) await Bun.sleep(2);
      const read = agents.read(workspace, started.value.id);
      expect(read.ok && read.value.folder).toBe('~/CodingProjects/cogniveil');
      expect(read.ok && read.value.repository).toBeNull();
    }
    agents.close();
  });
});

describe('tool usage caching and Today PR activity', () => {
  test('caches tool usage snapshots and surfaces PR requested changes and comments on Today', async () => {
    const clock = createFakeClock('2026-12-29T12:00:00.000Z');
    const contexts = createFakeWorkspaceContexts(clock);
    const workspace = contexts.create('acme');
    const fakeTools = createFakeReviewTools();

    workspace.machines.save({
      id: 'm1',
      device: 'darknet.local',
      system: 'linux',
      login: null,
      ownClaude: false,
      check: null,
      library: null,
    });

    fakeTools.setUsageProbe(
      [
        '===AGY===',
        JSON.stringify({
          plan: 'Google AI Pro',
          quotas: [{ label: 'Gemini Pro', usedPercent: 42, resetsAt: '2026-12-29T18:00:00Z' }],
        }),
        '===AGY_EXIT:0===',
        '===CODEX===',
        'SESSIONS:14',
        '"rate_limits":{"plan_type":"pro","primary":{"used_percent":25,"window_minutes":300,"resets_at":1798560000}}',
        '===CLAUDE===',
        'SESSIONS:9',
        '===END===',
      ].join('\n'),
    );

    saveToolUsageSettings(workspace, { refreshMinutes: 15 });
    const refreshed = await refreshToolUsage(workspace, {
      clock,
      reviewTools: fakeTools.reviewTools,
      isOnline: () => true,
    });
    expect(refreshed.ok).toBe(true);
    const cached = readToolUsage(workspace, { isOnline: () => true });
    expect(cached.refreshMinutes).toBe(15);
    const agyItem = cached.items.find((item) => item.tool === 'agy');
    expect(agyItem?.plan).toBe('Google AI Pro');
    expect(agyItem?.quotas[0]?.usedPercent).toBe(42);
    const codexItem = cached.items.find((item) => item.tool === 'codex');
    expect(codexItem?.quotas[0]?.usedPercent).toBe(25);
    expect(codexItem?.activity?.sessionsCount).toBe(14);

    // Populate a PR authored by the user with requested changes and an unread reviewer comment.
    workspace.connections.add({
      id: 'gh-1',
      service: 'github',
      label: 'GitHub',
      address: null,
      email: null,
      lastCheck: null,
    });
    const pr: ForgeChange = {
      repository: 'acme/web',
      number: 1,
      title: 'feat: role export guard',
      author: 'sam',
      url: 'https://github.com/acme/web/pull/1',
      createdAt: '2026-12-29T08:00:00.000Z',
      updatedAt: '2026-12-29T11:30:00.000Z',
      draft: false,
      sourceBranch: 'feat/export-guard',
      targetBranch: 'main',
      headCommit: 'a'.repeat(40),
      fromFork: false,
      size: { files: 2, additions: 40, deletions: 5 },
      checks: 'passed',
      conflicts: true,
      changesRequested: [{ by: 'ana', askedAgain: false }],
      mine: true,
      request: null,
      reviewed: null,
    };

    workspace.changes.save({
      id: 'gh-1:acme/web#1',
      connectionId: 'gh-1',
      listed: pr,
      hidden: null,
      looked: { commit: pr.headCommit, at: '2026-12-29T10:00:00.000Z' },
      reviewedCommit: null,
    });
    workspace.changeLists.save({
      id: 'gh-1',
      completeAt: '2026-12-29T11:55:00.000Z',
      triedAt: '2026-12-29T11:55:00.000Z',
      problem: null,
      toReview: [],
      mine: ['gh-1:acme/web#1'],
      open: {},
    });
    workspace.details.save({
      id: 'gh-1:acme/web#1',
      changeId: 'gh-1:acme/web#1',
      readAt: '2026-12-29T11:55:00.000Z',
      detail: { ...pr, description: '', open: true, baseCommit: 'a', startCommit: 'a' },
      threads: [
        {
          id: 't1',
          place: { kind: 'change' },
          outdated: false,
          resolved: false,
          comments: [
            {
              id: 'c1',
              author: 'ana',
              body: 'Please also check archived workspaces before exporting.',
              at: '2026-12-29T11:30:00.000Z',
              url: 'https://github.com/acme/web/pull/1#issuecomment-1',
              mine: false,
            },
          ],
        },
      ],
    });

    const today = readToday(
      {
        clock,
        contexts,
        workspaces: createFakeWorkspaces(),
        runningTimer: createFakeRunningTimer(),
        listAgents: () => [],
        listQuestions: () => [],
      },
      workspace,
      { tz: 'UTC' },
    );

    expect(today.myChangesActivity).toHaveLength(1);
    expect(today.myChangesActivity[0]).toMatchObject({
      changesRequested: true,
      conflicts: true,
      unreadCommentsCount: 1,
      attention: ['changes_requested', 'new_comments', 'conflicts'],
    });
    expect(today.myChangesActivity[0]?.latestComments[0]?.author).toBe('ana');
  });
});
