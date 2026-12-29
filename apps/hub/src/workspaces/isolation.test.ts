import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { join } from 'node:path';
import {
  type AgentQuestion,
  conversationPath,
  livePath,
  shellPath,
  terminalPath,
} from '@eng/contracts';
import { newId, type OpenForge, type OpenIssueTracker } from '@eng/core';
import {
  addNote,
  addWorldChange,
  addWorldTicket,
  createFakeAgentRuntime,
  createFakeCalendarFeeds,
  createFakeForge,
  createFakeIssueTracker,
  createFakeMachines,
  createFakeReviewEngine,
  createFakeReviewTools,
  createForgeWorld,
  createJiraWorld,
  fakeFingerprint,
} from '@eng/testing';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createTestHub } from '../test-hub';

// Tries every route inside a workspace with another workspace's IDs. New routes are picked up by
// themselves: a parameter or body this file doesn't know yet makes the test fail and say so.

/** Each token has a forge of its own, so whatever one workspace shows of the other's is a leak. */
const forges = new Map<string, ReturnType<OpenForge>>();
const trackers = new Map<string, ReturnType<OpenIssueTracker>>();
const calendarFeeds = new Map<string, string>();
const { machines, device, copies } = createFakeMachines(['laptop', 'spare', 'unused']);
const fakeAgents = createFakeAgentRuntime();
device('laptop').files.set('skills/review/SKILL.md', new TextEncoder().encode('Review'));
device('laptop').repositories.push({
  path: '/home/sam/web',
  remote: 'git@forge.example:acme/web.git',
  branch: 'main',
});
const fakeEngine = createFakeReviewEngine();
fakeEngine.setReview({
  output: {
    findings: [
      {
        ...{ place: { kind: 'change' }, severity: 'nit', text: 'Found by the review' },
        ...{ explanation: null, evidence: null, suggestion: null, possibleDuplicateOf: null },
      },
    ],
  },
});
const fakeReviewTools = createFakeReviewTools();
let sharedItemId: string;
const hub = await createTestHub({
  machines,
  agentRuntime: fakeAgents.runtime,
  reviewEngine: fakeEngine.engine,
  reviewTools: fakeReviewTools.reviewTools,
  openForge({ token }) {
    const forge = forges.get(token);
    if (!forge) throw new Error('No forge for this token');
    return forge;
  },
  openIssueTracker({ token }) {
    const tracker = trackers.get(token);
    if (!tracker) throw new Error('No Jira tracker for this token');
    return tracker;
  },
  openRedmine({ address }) {
    return {
      async whoAmI() {
        return { ok: true, value: { id: 1, login: 'sam', displayName: 'Sam' } };
      },
      async listProjects() {
        return { ok: true, value: [{ id: 1, name: 'Demo', identifier: 'demo' }] };
      },
      async listTrackers() {
        return { ok: true, value: [{ id: 1, name: 'Feature' }] };
      },
      async listActivities() {
        return { ok: true, value: [{ id: 9, name: 'Development', isDefault: true }] };
      },
      async findIssuesBySubject() {
        return { ok: true, value: [] };
      },
      async readIssue(issueId) {
        return {
          ok: true,
          value: {
            id: issueId,
            subject: `Issue ${issueId}`,
            url: `${address}/issues/${issueId}`,
            projectId: 1,
            projectName: 'Demo',
            status: 'New',
            isClosed: false,
          },
        };
      },
      async createIssue(input) {
        return {
          ok: true,
          value: {
            id: 500,
            subject: input.subject,
            url: `${address}/issues/500`,
            projectId: input.projectId,
            projectName: 'Demo',
            status: 'New',
            isClosed: false,
          },
        };
      },
      async listMyTimeEntries() {
        return { ok: true, value: [] };
      },
      async createTimeEntry(input) {
        return {
          ok: true,
          value: {
            id: 900,
            projectId: 1,
            projectName: 'Demo',
            issueId: input.issueId,
            activityId: input.activityId,
            activityName: 'Development',
            hours: input.hours,
            comments: input.comments ?? '',
            spentOn: input.spentOn,
          },
        };
      },
    };
  },
  calendarFeeds: createFakeCalendarFeeds((url) => calendarFeeds.get(url)),
});
let session: string;

beforeAll(async () => {
  session = await hub.setUp();
  const item = { kind: 'rule', name: 'shared', description: 'For everyone' };
  sharedItemId = JSON.parse((await send('POST', '/api/shared-library', item)).text).id;
});

afterAll(() => hub.close());

type Ids = Record<string, string>;
const commit = 'a'.repeat(40);
const place = { kind: 'change' };
const change = '/api/w/:workspaceId/changes/:changeId';
const agent = '/api/w/:workspaceId/agents/:agentId';
const ofProject = '/api/w/:workspaceId/projects/:projectId';

/** Something valid to send, for each route that takes a body. */
const bodies: Record<string, (ids: Ids, mark: string) => unknown> = {
  'POST /api/w/:workspaceId/connections': () => ({
    service: 'gitlab',
    label: 'Added by the test',
    token: 'added-token',
  }),
  'PUT /api/w/:workspaceId/connections/:connectionId/token': () => ({ token: 'replaced-token' }),
  'POST /api/w/:workspaceId/projects': ({ connectionId }) => ({
    connectionId,
    repository: 'acme/web',
  }),
  'PATCH /api/w/:workspaceId/projects/:projectId': () => ({ baseBranch: 'develop' }),
  'POST /api/w/:workspaceId/changes/hide': ({ changeId }) => ({ changeIds: [changeId] }),
  'POST /api/w/:workspaceId/changes/unhide': ({ changeId }) => ({ changeIds: [changeId] }),
  [`PUT ${change}/handled`]: ({ noteThreadId, noteCommentId }) => ({
    threadId: noteThreadId,
    commentId: noteCommentId,
  }),
  [`POST ${change}/send-comments`]: ({ talkingId, noteThreadId }) => ({
    agentId: talkingId,
    threadIds: [noteThreadId],
    text: 'Added by the test',
    promptId: crypto.randomUUID(),
  }),
  'POST /api/w/:workspaceId/machines': () => ({
    device: 'spare',
    login: { user: 'sam', fingerprint: fakeFingerprint('spare') },
  }),
  'PUT /api/w/:workspaceId/machines/:machineId/identity': () => ({
    fingerprint: fakeFingerprint('laptop'),
  }),
  'PUT /api/w/:workspaceId/projects/:projectId/checkouts/:machineId': () => ({ folder: '~/web' }),
  'POST /api/w/:workspaceId/library': (_, mark) => ({
    kind: 'rule',
    name: `added-by-${mark}`,
    description: 'Added by the test',
  }),
  'PUT /api/w/:workspaceId/library/:itemId/file': ({ changedAt }) => ({
    path: 'SKILL.md',
    text: 'Changed by the test',
    basedOn: changedAt,
  }),
  [`POST ${ofProject}/library`]: (_, mark) => ({
    kind: 'rule',
    name: `added-by-${mark}`,
    description: 'Added by the test',
  }),
  [`PUT ${ofProject}/library/:itemId/file`]: ({ changedAt }) => ({
    path: 'SKILL.md',
    text: 'Changed by the test',
    basedOn: changedAt,
  }),
  [`POST ${ofProject}/replaced-items`]: (_, mark) => ({ kind: 'skill', name: mark }),
  [`PUT ${ofProject}/switched-items`]: (_, mark) => ({ kind: 'skill', name: mark, on: false }),
  'POST /api/w/:workspaceId/default-rules': () => ({ name: 'conflicts' }),
  // The same item for both, because the shared library belongs to no workspace.
  'PUT /api/w/:workspaceId/shared-library': () => ({ itemId: sharedItemId, on: true }),
  'POST /api/w/:workspaceId/library-import': ({ machineId }) => ({
    machineId,
    folder: '~/skills/review',
    to: 'workspace',
  }),
  [`PUT ${change}/look`]: () => ({ commit }),
  [`PUT ${change}/viewed`]: () => ({ commit, path: 'src/total.ts', viewed: true }),
  [`POST ${change}/remarks`]: () => ({ commit, place, text: 'Added by the test' }),
  [`PATCH ${change}/remarks/:remarkId`]: () => ({ text: 'Changed by the test' }),
  [`POST ${change}/submissions`]: ({ remarkId }, mark) => ({
    commit,
    verdict: 'comment',
    summary: mark,
    comments: [{ remarkId, place, body: mark }],
  }),
  [`POST ${change}/ai-reviews`]: ({ machineId }) => ({
    machineId,
    tool: 'claude',
    model: null,
    effort: null,
  }),
  'POST /api/w/:workspaceId/ai-reviews/batch': ({ changeId, machineId }) => ({
    changeIds: [changeId],
    machineId,
    tool: 'claude',
    model: null,
    effort: null,
  }),
  'PUT /api/w/:workspaceId/review-settings': () => ({
    tool: 'codex',
    choices: { codex: { model: 'gpt-5.6-luna', effort: 'low' } },
  }),
  [`POST ${change}/follow-ups`]: ({ reviewId }, mark) => ({
    reviewId,
    place,
    question: `Question from ${mark}`,
  }),
  'POST /api/w/:workspaceId/jira/:jiraConnectionId/tickets/:ticketKey/transition': () => ({
    transitionId: '31',
  }),
  'POST /api/w/:workspaceId/timer/start': ({ jiraConnectionId }) => ({
    ticketKey: 'WEB-1',
    connectionId: jiraConnectionId,
  }),
  'POST /api/w/:workspaceId/time/entries': () => ({
    entryId: 'addedbythetest',
    ticketKey: 'WEB-1',
    spent: { kind: 'day', day: '2026-01-05', seconds: 3_600 },
    comment: 'Added by the test',
  }),
  'PATCH /api/w/:workspaceId/time/entries/:entryId': () => ({ comment: 'Updated by the test' }),
  'POST /api/w/:workspaceId/notes': () => ({
    kind: 'blocker',
    text: 'Added by the test',
  }),
  'PATCH /api/w/:workspaceId/notes/:noteId': () => ({ resolved: true }),
  'POST /api/w/:workspaceId/agent-proposal': ({ changeId, remarkId }) => ({
    source: { kind: 'findings', changeId, remarkIds: [remarkId] },
  }),
  'POST /api/w/:workspaceId/agents': ({ projectId, machineId }, mark) => ({
    source: { kind: 'project', projectId },
    projectId,
    machineId,
    worktree: false,
    ...{ tool: 'claude', model: null, permissions: 'manual' },
    prompt: mark,
  }),
  'POST /api/w/:workspaceId/machines/:machineId/terminals': () => ({
    ...{ do: 'open', id: crypto.randomUUID(), from: null, place: 'space' },
  }),
  'POST /api/w/:workspaceId/machines/:machineId/terminals/close': () => ({
    ...{ what: 'terminal', id: 'none', accepted: [] },
  }),
  [`POST ${agent}/prompt`]: () => ({
    text: 'Sent by the test',
    promptId: crypto.randomUUID(),
  }),
  [`POST ${agent}/waiting/send`]: ({ promptId }) => ({ promptId }),
  [`POST ${agent}/waiting/remove`]: ({ promptId }) => ({ promptId }),
  [`POST ${agent}/permissions`]: () => ({ permissions: 'manual' }),
  [`POST ${agent}/settings`]: () => ({ model: 'haiku', permissions: 'manual' }),
  [`POST ${agent}/files`]: () => ({ name: 'notes.txt', content: 'aGVsbG8=' }),
  [`POST ${agent}/answer`]: () => ({ questionId: 'question', key: '1' }),
  [`POST ${agent}/remove`]: ({ lossId }) => ({ lossId }),
  [`PUT ${agent}/mute`]: () => ({ muted: true }),
  'POST /api/w/:workspaceId/mcp-connections': () => ({ name: 'Added by the test' }),
  'POST /api/w/:workspaceId/questions/:userQuestionId/answer': () => ({ answer: 'Yes' }),
  'PUT /api/w/:workspaceId/notifications/settings': () => ({
    enabled: true,
    quietHours: { enabled: true, start: '22:00', end: '08:00', timeZone: 'UTC' },
  }),
  'PUT /api/w/:workspaceId/agent-settings': () => ({
    locationMode: 'directory',
    defaultDirectory: '~/projects',
    defaultWorktree: false,
    workMode: 'work',
    prPolicy: 'commit_only',
    tool: 'claude',
    choices: { claude: { model: 'sonnet', permissions: 'manual' } },
  }),
  'POST /api/w/:workspaceId/tool-usage/refresh': ({ machineId }) => ({
    machineId,
    tool: 'claude',
  }),
  'PUT /api/w/:workspaceId/tool-usage/settings': () => ({ refreshMinutes: 30 }),
  'POST /api/w/:workspaceId/calendars': (_, mark) => ({
    provider: 'outlook',
    label: `Calendar ${mark}`,
    url: `https://outlook.office365.com/owa/calendar/${mark}/reachcalendar.ics`,
  }),
  'PATCH /api/w/:workspaceId/calendars/:calendarId': () => ({
    label: 'Updated by the test',
  }),
  'POST /api/w/:workspaceId/calendars/sync': ({ calendarId }) => ({ calendarId }),
  'POST /api/w/:workspaceId/time/entries/batch': ({ ticketKey, jiraConnectionId }) => ({
    entries: [
      {
        entryId: 'batch000000000001',
        ticketKey,
        connectionId: jiraConnectionId,
        spent: { kind: 'day', day: '2026-01-05', seconds: 900 },
        comment: 'Batch',
      },
    ],
  }),
  'POST /api/w/:workspaceId/time/draft': () => ({
    from: '2026-01-05',
    to: '2026-01-05',
    tz: 'UTC',
  }),
  'POST /api/w/:workspaceId/time/draft/improve': () => ({
    from: '2026-01-05',
    to: '2026-01-05',
    tz: 'UTC',
  }),
  'PUT /api/w/:workspaceId/redmine/:connectionId/settings': () => ({
    defaultProjectId: 1,
    dailyTargetHours: 4,
  }),
  'POST /api/w/:workspaceId/redmine/:connectionId/resolve': ({ ticketKey }) => ({
    ticketKeys: [ticketKey],
  }),
  'POST /api/w/:workspaceId/redmine/:connectionId/issues': ({ ticketKey }) => ({
    ticketKey,
    subject: `${ticketKey} - Created`,
    projectId: 1,
  }),
  'POST /api/w/:workspaceId/redmine/:connectionId/push/plan': () => ({
    scope: 'day',
    date: '2026-01-05',
    tz: 'UTC',
  }),
  'POST /api/w/:workspaceId/redmine/:connectionId/push/execute': () => ({
    issuesToCreate: [],
    entriesToPush: [],
  }),
  'POST /api/w/:workspaceId/redmine/:connectionId/pull/plan': () => ({
    scope: 'day',
    date: '2026-01-05',
  }),
  'POST /api/w/:workspaceId/redmine/:connectionId/pull/execute': ({ ticketKey }) => ({
    entries: [
      {
        redmineTimeEntryId: 901,
        issueId: 500,
        issueUrl: 'https://redmine.example.com/issues/500',
        ticketKey,
        spentOn: '2026-01-05',
        seconds: 1800,
      },
    ],
  }),
};

const queries: Record<string, string> = {
  'GET /api/w/:workspaceId/ticket-record': 'ticketKey=WEB-1',
  'GET /api/w/:workspaceId/devices': 'search=yes',
  'GET /api/w/:workspaceId/device-identity': 'device=spare',
  'DELETE /api/w/:workspaceId/library/:itemId/file': 'path=notes.md',
  [`DELETE ${ofProject}/library/:itemId/file`]: 'path=notes.md',
  'GET /api/w/:workspaceId/machines/:machineId/skills': 'folder=~/skills',
  'GET /api/w/:workspaceId/machines/:machineId/repositories': 'folder=~/',
  [`GET ${change}/patches`]: `commit=${commit}`,
  [`GET ${change}/branch-place`]: 'machineId=MACHINE&for=conflicts',
  [`GET ${agent}/patches`]: 'commit=VERSION',
  [`GET ${agent}/lines`]: 'commit=VERSION&path=a.txt&start=1&end=1',
  [`GET ${change}/lines`]: `commit=${commit}&path=src/total.ts&start=1&end=2`,
};

const inWorkspace = '/api/w/:workspaceId/';
const routes = hub.app.routes
  .filter(({ method, path }) => method !== 'ALL' && path.startsWith(inWorkspace))
  .map(({ method, path }) => ({ method, path, name: `${method} ${path}` }));

async function send(method: string, path: string, body?: unknown) {
  const response = await hub.request(method, path, { session, body });
  return { status: response.status, text: await response.text() };
}

/** A workspace holding one of everything that has an ID, all of it containing `mark`. */
async function createFull(mark: string) {
  const workspace = JSON.parse(
    (await send('POST', '/api/workspaces', { name: mark, colour: 'teal' })).text,
  );
  const world = createForgeWorld();
  const listed = addWorldChange(world, {
    ...{ author: 'sam', title: mark, headCommit: commit, conflicts: true },
  });
  const note = addNote(listed, { body: mark });
  world.repositories.get('acme/web')?.files.set(`${commit}:src/total.ts`, `${mark}\n${mark}\n`);
  forges.set(`token-${mark}`, createFakeForge(world));

  const ticketKey = `${mark.replace(/[^A-Za-z0-9]/g, '').toUpperCase()}-1`;
  const jiraSite = `https://${mark}.atlassian.net`;
  const jiraWorld = createJiraWorld({ siteUrl: jiraSite });
  addWorldTicket(jiraWorld, { key: ticketKey, summary: mark, description: mark });
  trackers.set(`jira-token-${mark}`, createFakeIssueTracker(jiraWorld));

  const inside = `/api/w/${workspace.id}`;
  const make = async (method: string, path: string, body?: unknown) => {
    const { status, text } = await send(method, `${inside}${path}`, body);
    if (status !== 200) throw new Error(`${method} ${path}: ${text}`);
    return JSON.parse(text);
  };
  const connect = () =>
    make('POST', '/connections', { service: 'github', label: mark, token: `token-${mark}` });
  const used = await connect();
  const jiraConnection = await make('POST', '/connections', {
    service: 'jira',
    label: `Jira ${mark}`,
    token: `jira-token-${mark}`,
    address: jiraSite,
    email: 'sam@acme.com',
  });
  const redmineConnection = await make('POST', '/connections', {
    service: 'redmine',
    label: `Redmine ${mark}`,
    token: `redmine-token-${mark}`,
    address: `https://redmine.${mark}.example.com`,
  });
  const project = await make('POST', '/projects', {
    connectionId: used.id,
    repository: 'acme/web',
  });
  const { groups } = await make('GET', '/changes?list=mine');
  const changeId = groups[0].changes[0].id;
  await make('GET', `/changes/${changeId}`);
  const review = { commit, verdict: 'comment', summary: mark, comments: [] };
  const submission = await make('POST', `/changes/${changeId}/submissions`, review);
  const remark = await make('POST', `/changes/${changeId}/remarks`, { commit, place, text: mark });
  // The same device in both workspaces, which must still not know of each other.
  const machine = await make('POST', '/machines', {
    device: 'laptop',
    login: { user: mark, fingerprint: fakeFingerprint('laptop') },
  });
  await make('PUT', `/projects/${project.id}/checkouts/${machine.id}`, { folder: '~/web' });
  const aiReview = await make('POST', `/changes/${changeId}/ai-reviews`, {
    machineId: machine.id,
    tool: 'claude',
    model: null,
    effort: null,
  });
  // Wait for the fake AI review to finish so follow-ups and subsequent starts can run cleanly.
  for (let i = 0; i < 40; i += 1) {
    const opened = await make('GET', `/changes/${changeId}?saved=yes`);
    if (opened.aiReview?.state === 'finished') break;
    await Bun.sleep(10);
  }
  const thread = await make('POST', `/changes/${changeId}/follow-ups`, {
    reviewId: aiReview.id,
    place,
    question: mark,
  });
  for (let i = 0; i < 40; i += 1) {
    const opened = await make('GET', `/changes/${changeId}?saved=yes`);
    if (opened.followUps[0]?.state === 'idle') break;
    await Bun.sleep(10);
  }
  const item = await make('POST', '/library', { kind: 'skill', name: mark, description: mark });
  const { changedAt } = await make('PUT', `/library/${item.id}/file`, {
    path: 'notes.md',
    text: mark,
    basedOn: item.changedAt,
  });
  const inProject = `/projects/${project.id}/library`;
  const ownItem = await make('POST', inProject, {
    ...{ kind: 'skill', name: `own-${mark}`, description: mark },
  });
  const ownNotes = await make('PUT', `${inProject}/${ownItem.id}/file`, {
    ...{ path: 'notes.md', text: mark, basedOn: ownItem.changedAt },
  });
  const timeEntry = await make('POST', '/time/entries', {
    entryId: newId(),
    ticketKey,
    spent: { kind: 'day', day: '2026-01-05', seconds: 3_600 },
    comment: mark,
  });
  const dayNote = await make('POST', '/notes', {
    kind: 'blocker',
    text: mark,
    ticketKey,
  });
  await make('PUT', `/projects/${project.id}/checkouts/${machine.id}`, { folder: '~/web' });
  const startAgent = async () => {
    const started = await make('POST', '/agents', {
      source: { kind: 'project', projectId: project.id },
      projectId: project.id,
      machineId: machine.id,
      worktree: true,
      ...{ tool: 'claude', model: null, permissions: 'manual' },
      prompt: mark,
    });
    while (!fakeAgents.isRunning(started.id)) await Bun.sleep(1);
    await Bun.sleep(1);
    return started.id;
  };
  const agentId = await startAgent();
  const shellId = `shell-${mark}`;
  const subagentId = `sub-${mark}`;
  fakeAgents.setDetails(agentId, {
    shells: [
      {
        id: shellId,
        command: `echo ${mark}`,
        description: mark,
        state: 'running',
        exitCode: null,
        startedAt: '2026-12-28T10:00:00.000Z',
        endedAt: null,
        durationMs: null,
        output: mark,
        hasLiveOutput: true,
        canStop: true,
      },
    ],
    subagents: [
      {
        id: subagentId,
        title: mark,
        role: 'Explore',
        prompt: mark,
        state: 'done',
        startedAt: '2026-12-28T10:00:00.000Z',
        endedAt: '2026-12-28T10:00:04.000Z',
        durationMs: 4000,
        stepCount: 1,
        recentSteps: [mark],
        result: mark,
        hasConversation: true,
      },
    ],
    telemetry: {
      turnStartedAt: '2026-12-28T10:00:00.000Z',
      lastTurnMs: 4000,
      model: 'claude-sonnet-4-6',
      tokens: { input: 100, output: 50, cached: null },
      context: { used: 100, limit: 200_000 },
    },
  });
  fakeAgents.setShellOutput(agentId, shellId, `output-${mark}`);
  fakeAgents.setSubagentConversation(agentId, subagentId, [
    { id: '1', kind: 'prompt', text: mark },
    { id: '2', kind: 'answer', text: `answer-${mark}` },
  ]);
  fakeAgents.set(agentId, { activity: 'asking' }, question(mark));
  // One that asks nothing, for telling it something.
  const talkingId = await startAgent();
  fakeAgents.set(talkingId, { activity: 'waiting' });
  // One at work, with something that waits for it.
  const busyId = await startAgent();
  const promptId = crypto.randomUUID();
  await make('POST', `/agents/${busyId}/prompt`, { text: mark, promptId });
  const { folder } = await make('GET', `/agents/${agentId}`);
  Object.assign(copies.work(folder), {
    diff: `diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+${mark}\n`,
    files: new Map([['a.txt', `${mark}\n`]]),
    uncommitted: [`${mark}.txt`],
  });
  const { version } = await make('GET', `/agents/${agentId}/changes`);
  const name = `${mark}.png`;
  const content = Buffer.from(`\x89PNG\r\n\x1a\n${mark}`, 'latin1').toString('base64');
  await make('POST', `/agents/${agentId}/files`, { name, content });
  const loss = await make('GET', `/agents/${agentId}/loss`);
  // Neither can be removed while an agent runs there or nothing uses it.
  const unused = await make('POST', '/machines', {
    device: 'unused',
    login: { user: mark, fingerprint: fakeFingerprint('unused') },
  });
  const terminal = await make('POST', '/mcp-connections', { name: mark });
  const calUrl = `https://outlook.office365.com/owa/calendar/${mark}/reachcalendar.ics`;
  calendarFeeds.set(
    calUrl,
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      `UID:uid-${mark}`,
      `SUMMARY:Standup ${mark}`,
      'DTSTART:20261229T090000Z',
      'DTEND:20261229T093000Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'),
  );
  const addedCalendar = await make('POST', '/calendars', {
    provider: 'outlook',
    label: `Cal ${mark}`,
    url: calUrl,
  });
  await make('PUT', '/agent-settings', {
    locationMode: 'directory',
    defaultDirectory: `~/${mark}`,
    defaultWorktree: false,
    workMode: 'work',
    prPolicy: 'commit_only',
    tool: 'claude',
    choices: {},
  });
  await make('POST', '/tool-usage/refresh', {});
  const { remarks } = await make('GET', `/changes/${changeId}?saved=yes`);
  const finding = remarks.find(({ author }: { author: string }) => author === 'ai');
  // It leaves without the answer, so the question stays open.
  const asking = await connectTools(terminal.token);
  const left = asking.callTool({ name: 'ask_user', arguments: { question: mark } }).catch(() => {});
  let questionId: string | undefined;
  while (!questionId) {
    await Bun.sleep(1);
    questionId = (await make('GET', '/questions')).questions[0]?.id;
  }
  await asking.close();
  await left;
  const ids: Ids = {
    calendarId: addedCalendar.id,
    mcpConnectionId: terminal.connection.id,
    userQuestionId: questionId,
    findingId: finding.id,
    agentId,
    name,
    shellId,
    subagentId,
    talkingId,
    busyId,
    promptId,
    version,
    lossId: loss.id,
    unusedMachineId: unused.id,
    itemId: item.id,
    changedAt,
    projectItemId: ownItem.id,
    projectItemChangedAt: ownNotes.changedAt,
    workspaceId: workspace.id,
    // Nothing uses this one, so it can be removed.
    connectionId: (await connect()).id,
    jiraConnectionId: jiraConnection.id,
    redmineConnectionId: redmineConnection.id,
    projectId: project.id,
    changeId,
    remarkId: remark.id,
    noteThreadId: `thread-${note.id}`,
    noteCommentId: `${note.id}`,
    submissionId: submission.id,
    machineId: machine.id,
    reviewId: aiReview.id,
    threadId: thread.id,
    ticketKey,
    tool: 'claude',
    entryId: timeEntry.id,
    noteId: dayNote.id,
  };
  return { mark, ids, token: terminal.token as string };
}

const question = (text: string): AgentQuestion => ({
  ...{ id: 'question', kind: 'question', text, actions: [], leftOut: [] },
  options: [{ key: '1', label: 'Yes', detail: null, isCurrent: false }],
});

function addressOf(path: string, ids: Ids): string {
  return path.replaceAll(/:(\w+)/g, (_, name) => {
    const id = ids[name];
    if (!id) throw new Error(`Add something with a ${name} to createFull in this test`);
    return id;
  });
}

/** Everything in the workspace's database, whatever tables it has. */
function contentsOf({ ids }: { ids: Ids }) {
  const file = join(hub.folder, 'data/workspaces', ids.workspaceId ?? '', 'workspace.sqlite');
  using database = new Database(file, { readonly: true });
  // Bun closes only so many queries by itself, and there are more tables than that.
  const read = (query: string) => {
    using statement = database.prepare<{ name: string }, []>(query);
    return statement.all();
  };
  return read("SELECT name FROM sqlite_master WHERE type = 'table'").map(({ name }) => [
    name,
    read(`SELECT * FROM "${name}"`),
  ]);
}

/** Some things can't be done to the same one. */
async function suited(
  { mark, ids }: { mark: string; ids: Ids },
  name: string,
): Promise<{ mark: string; ids: Ids }> {
  const { talkingId = '', busyId = '', unusedMachineId = '' } = ids;
  if (name.includes('/redmine/:connectionId/')) {
    return { mark, ids: { ...ids, connectionId: ids.redmineConnectionId ?? '' } };
  }
  if (name.includes(`${ofProject}/library/`)) {
    const { projectItemId: itemId = '', projectItemChangedAt: changedAt = '' } = ids;
    return { mark, ids: { ...ids, itemId, changedAt } };
  }
  if (name.endsWith('/continue')) fakeAgents.end(talkingId);
  if (/\/(prompt|continue|settings)$/.test(name))
    return { mark, ids: { ...ids, agentId: talkingId } };
  if (name.includes('/waiting/')) return { mark, ids: { ...ids, agentId: busyId } };
  if (name.endsWith('/permissions')) {
    const machine = { id: ids.machineId ?? '', device: 'laptop', login: null };
    fakeAgents.addOutside(machine, `outside-${mark}`, { folder: '/elsewhere', doing: mark });
    const { text } = await send('GET', `/api/w/${ids.workspaceId}/agents`);
    const [outside] = JSON.parse(text).agents.filter((each: { outside: boolean }) => each.outside);
    return { mark, ids: { ...ids, agentId: outside.id } };
  }
  if (name === 'DELETE /api/w/:workspaceId/machines/:machineId') {
    return { mark, ids: { ...ids, machineId: unusedMachineId } };
  }
  return { mark, ids };
}

let count = 0;

test('there are routes to try', () => {
  expect(routes.length).toBeGreaterThanOrEqual(24);
  const outside = hub.app.routes.filter(
    ({ path }) => path.includes(':workspaceId') && !path.startsWith(inWorkspace),
  );
  expect(outside.map(({ path }) => path)).toEqual(['/api/workspaces/:workspaceId']);
});

const sockets: string[] = [livePath, terminalPath, shellPath, conversationPath];
const isSocket = ({ path }: { path: string }) => sockets.includes(path);

test('the sockets are the only routes that this file does not try', () => {
  expect(routes.filter(isSocket)).toHaveLength(sockets.length);
});

test.each(routes.filter((route) => !isSocket(route)))(
  '$name reaches only its own workspace',
  async ({ method, path, name }) => {
    count += 1;
    const mine = await suited(await createFull(`mine-${count}`), name);
    const theirs = await suited(await createFull(`theirs-${count}`), name);
    const before = contentsOf(theirs);
    const bodyFor = (ids: Ids) => bodies[name]?.(ids, mine.mark);
    const body = bodyFor(mine.ids);
    const search = queries[name]
      ? `?${queries[name].replace('VERSION', mine.ids.version ?? '').replace('MACHINE', mine.ids.machineId ?? '')}`
      : '';
    const { workspaceId, ...theirThings } = theirs.ids;
    const namesOneThing = path.slice(inWorkspace.length).includes(':');
    if (namesOneThing) {
      const ids = { ...mine.ids, ...theirThings };
      const crossed = await send(method, addressOf(path, ids) + search, body);
      expect(crossed.status).toBe(404);
      expect(crossed.text).not.toContain(theirs.mark);
    } else if (!Bun.deepEquals(body, bodyFor(theirs.ids))) {
      const crossed = await send(method, addressOf(path, mine.ids), bodyFor(theirs.ids));
      expect(crossed.status).toBe(404);
      expect(crossed.text).not.toContain(theirs.mark);
    }
    // One thing of theirs inside one of ours, such as their comment on our change.
    const last = [...path.matchAll(/:(\w+)/g)].at(-1)?.[1] ?? '';
    // `:tool` names a fixed coding tool, not a record of a workspace; verify unknown ones are 404.
    const nestedValue = last === 'tool' ? 'not-a-tool' : (theirs.ids[last] ?? '');
    const nested = { ...mine.ids, [last]: nestedValue };
    if (namesOneThing) {
      expect((await send(method, addressOf(path, nested) + search, body)).status).toBe(404);
    }

    // The same request with its own IDs works, so it was the ID that was refused above.
    const own = await send(method, addressOf(path, mine.ids) + search, body);
    if (own.status === 400) throw new Error(`Add a body for "${name}" to bodies: ${own.text}`);
    expect(own.status).toBe(200);
    expect(own.text).not.toContain(theirs.mark);
    expect(contentsOf(theirs)).toEqual(before);

    const unknown = addressOf(path, { ...mine.ids, workspaceId: 'nope' }) + search;
    expect((await send(method, unknown, body)).status).toBe(404);
  },
);

/** What each tool is given: the IDs and names of the workspace that `ids` are of. */
const toolInputs: Record<string, (ids: Ids, mark: string) => Record<string, unknown>> = {
  find_tickets: () => ({}),
  read_ticket: ({ ticketKey, jiraConnectionId: connectionId }) => ({ ticketKey, connectionId }),
  read_timer: () => ({}),
  list_time: () => ({ date: '2026-01-05' }),
  list_notes: () => ({}),
  list_changes: () => ({}),
  read_findings: ({ changeId }) => ({ changeId }),
  list_findings_to_fix: ({ changeId }) => ({ changeId }),
  mark_finding_fixed: ({ findingId }) => ({ findingId, note: 'Added by the test' }),
  ask_user: () => ({ question: 'Asked by the test' }),
  read_answer: ({ userQuestionId: questionId }) => ({ questionId }),
  read_standup: () => ({}),
  list_rules_and_skills: () => ({ repository: 'acme/web' }),
  read_rule_or_skill: (_, mark) => ({ kind: 'skill', name: mark }),
  log_time: ({ ticketKey, jiraConnectionId: connectionId }) => ({
    ...{ ticketKey, connectionId, minutes: 5 },
  }),
  log_time_batch: ({ ticketKey, jiraConnectionId: connectionId }) => ({
    entries: [{ ticketKey, connectionId, minutes: 5 }],
  }),
  start_timer: ({ ticketKey, jiraConnectionId: connectionId }) => ({ ticketKey, connectionId }),
  stop_timer: () => ({}),
  add_note: () => ({ kind: 'blocker', text: 'Added by the test' }),
  resolve_note: ({ noteId }) => ({ noteId }),
};

async function connectTools(token: string) {
  const client = new Client({ name: 'test', version: '1' });
  const transport = new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
    fetch: async (url, init) => {
      const headers = new Headers(init?.headers);
      headers.set('host', 'localhost');
      return hub.app.request(String(url), { ...init, headers });
    },
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

test('every tool reaches only its own workspace, and says nothing about another', async () => {
  const mine = await createFull('mine-tools');
  const theirs = await createFull('theirs-tools');
  const { workspaceId, ticketKey, jiraConnectionId: connectionId } = theirs.ids;
  // Theirs has the one timer that runs, and mine must not learn of it.
  await send('POST', `/api/w/${workspaceId}/timer/start`, { ticketKey, connectionId });
  const before = contentsOf(theirs);
  const client = await connectTools(mine.token);
  const { tools } = await client.listTools();
  expect(tools.map(({ name }) => name).sort()).toEqual(Object.keys(toolInputs).sort());

  const call = async (name: string, { ids, mark }: { ids: Ids; mark: string }) => {
    const input = toolInputs[name]?.(ids, mark) ?? {};
    const { content, isError } = await client.callTool({ name, arguments: input });
    return { text: JSON.stringify(content), isError: isError === true };
  };
  const timer = async () =>
    JSON.parse((await send('GET', '/api/timer')).text).timer?.workspaceId as string | undefined;
  // Starting comes last, as the hub has one timer, and starting it here stops theirs.
  const names = tools.map(({ name }) => name).filter((name) => name !== 'start_timer');
  // What waits for the user would otherwise keep this test waiting.
  const questions = `/api/w/${mine.ids.workspaceId}/questions`;
  await send('POST', `${questions}/${mine.ids.userQuestionId}/answer`, { answer: 'Yes' });
  const answerTheTest = async () => {
    while (true) {
      const [asked] = JSON.parse((await send('GET', questions)).text).questions;
      if (asked) return send('POST', `${questions}/${asked.id}/dismiss`);
      await Bun.sleep(1);
    }
  };
  for (const name of [...names, 'start_timer']) {
    const input = (of: typeof mine) => toolInputs[name]?.(of.ids, of.mark);
    if (!Bun.deepEquals(input(mine), input(theirs))) {
      const crossed = await call(name, theirs);
      expect([name, crossed.isError]).toEqual([name, true]);
      expect(crossed.text.replaceAll(theirs.mark, '')).not.toContain('theirs');
    }
    if (name === 'start_timer') {
      expect(contentsOf(theirs)).toEqual(before);
      expect(await timer()).toBe(workspaceId);
    }
    const [own] = await Promise.all([call(name, mine), name === 'ask_user' && answerTheTest()]);
    expect([name, own.isError, own.text]).toEqual([name, false, own.text]);
    expect(own.text).not.toContain(theirs.mark);
    expect(own.text).not.toContain(workspaceId ?? '');
  }
  expect(await timer()).toBe(mine.ids.workspaceId);
  await client.close();
});
