import { createApp } from '../apps/hub/src/app';
import { readConfig } from '../apps/hub/src/config';
import { createLiveSockets } from '../apps/hub/src/live/live-sockets';
import { createLogger } from '../apps/hub/src/logger';
import { openStorage } from '../apps/hub/src/open-storage';
import { serve } from '../apps/hub/src/serve';
import { createCalendarFeeds } from '../packages/calendar/src/index';
import type {
  AgentCommand,
  AgentQuestion,
  ConversationItem,
  FoundTool,
  Place,
  ReviewModel,
  ReviewTool,
  SessionDetails,
  SessionTelemetry,
} from '../packages/contracts/src/index';
import {
  addFindings,
  type BranchProblem,
  type ConflictedFiles,
  type NewFinding,
  newId,
  type ReviewTools,
  type SeenAgent,
  type TicketDetail,
} from '../packages/core/src/index';
import { createGithub } from '../packages/forge/src/github/github';
import { createGitlab } from '../packages/forge/src/gitlab/gitlab';
import {
  addNote,
  addWorldChange,
  createFakeAgentRuntime,
  createFakeMachines,
  createFakeReviewEngine,
  createFakeTicketReader,
  createForgeWorld,
  type FakeFollowUpPlan,
  type FakeReviewPlan,
  type FakeWork,
  type ForgeWorld,
  publishedBy,
  requestReview,
  serveGithub,
  serveGitlab,
  type WorldChange,
} from '../packages/testing/src/index';

// The real hub, but its GitHub and GitLab only exist in this process. Tests change what is on them
// through a second port.

export const token = 'test-token';

const defaultFoundTools: FoundTool[] = [
  {
    tool: 'claude',
    path: '/usr/local/bin/claude',
    version: '2.1.0',
    signedIn: true,
    canReview: true,
    problem: null,
  },
  {
    tool: 'codex',
    path: '/usr/local/bin/codex',
    version: '0.180.0',
    signedIn: true,
    canReview: true,
    problem: null,
  },
  {
    tool: 'agy',
    path: '/usr/local/bin/agy',
    version: '1.6.4',
    signedIn: null,
    canReview: true,
    problem: null,
  },
  {
    tool: 'gemini',
    path: '/usr/local/bin/gemini',
    version: '0.9.0',
    signedIn: false,
    canReview: false,
    problem: 'Gemini CLI cannot yet be held to a review’s read-only limits.',
  },
  {
    tool: 'opencode',
    path: null,
    version: null,
    signedIn: null,
    canReview: false,
    problem: null,
  },
  {
    tool: 'cursor',
    path: null,
    version: null,
    signedIn: null,
    canReview: false,
    problem: null,
  },
  {
    tool: 'pi',
    path: null,
    version: null,
    signedIn: null,
    canReview: false,
    problem: null,
  },
];

const defaultModels: Record<ReviewTool, ReviewModel[]> = {
  claude: [
    { id: 'opus', name: 'Claude Opus', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { id: 'sonnet', name: 'Claude Sonnet', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { id: 'haiku', name: 'Claude Haiku', efforts: ['low', 'medium', 'high'] },
  ],
  codex: [
    { id: 'gpt-5.3-codex', name: 'GPT-5.3 Codex', efforts: ['low', 'medium', 'high', 'xhigh'] },
    { id: 'gpt-5.2-codex', name: 'GPT-5.2 Codex', efforts: ['low', 'medium', 'high'] },
  ],
  agy: [
    { id: 'gemini-3-pro', name: 'Gemini 3 Pro', efforts: [] },
    { id: 'gemini-3-flash', name: 'Gemini 3 Flash', efforts: [] },
  ],
  gemini: [],
  opencode: [],
  cursor: [],
  pi: [],
};

const result = readConfig(process.env);
if (!result.ok) throw new Error(result.problems.join('\n'));
const { host, port, dataFolder, keyFile, logLevel } = result.config;
const logger = createLogger(logLevel);
const clock = { now: () => new Date() };
const setupCode = newId();
const worlds = { github: createForgeWorld(), gitlab: createForgeWorld() };
const github = serveGithub(worlds.github, token);
const gitlab = serveGitlab(worlds.gitlab, token);

const storage = await openStorage({ dataFolder, keyFile, clock, logger });
const fakeAgents = createFakeAgentRuntime();
const { machines, device, copies } = createFakeMachines(['laptop', 'build-box']);
const fakeEngine = createFakeReviewEngine();
const fakeTickets = createFakeTicketReader();

const foundByMachine = new Map<string, FoundTool[]>();
const findFailureByMachine = new Map<string, boolean>();
const modelsByTool = new Map<ReviewTool, ReviewModel[]>(
  (Object.entries(defaultModels) as [ReviewTool, ReviewModel[]][]).map(([tool, list]) => [
    tool,
    list,
  ]),
);
const modelFailureByTool = new Map<ReviewTool, string>();

const reviewTools: ReviewTools = {
  async find(machine) {
    if (!device(machine.device).awake) return { ok: false, problem: 'no_answer' };
    if (findFailureByMachine.get(machine.device)) return { ok: false, problem: 'failed' };
    return { ok: true, value: foundByMachine.get(machine.device) ?? defaultFoundTools };
  },
  async models(machine, tool) {
    if (!device(machine.device).awake)
      return { ok: false, problem: { kind: 'machine', problem: 'no_answer' } };
    const failed = modelFailureByTool.get(tool);
    if (failed) return { ok: false, problem: { kind: 'failed', message: failed } };
    return { ok: true, value: modelsByTool.get(tool) ?? [] };
  },
  async probeUsage() {
    return {
      ok: true,
      value: [
        '===AGY===',
        JSON.stringify({
          plan: 'Google AI Pro',
          quotas: [{ label: 'Gemini Pro', usedPercent: 35, resetsAt: '2026-12-29T18:00:00Z' }],
        }),
        '===AGY_EXIT:0===',
        '===CODEX===',
        'SESSIONS:12',
        '"rate_limits":{"plan_type":"pro","primary":{"used_percent":28,"window_minutes":300,"resets_at":1798560000}}',
        '===CLAUDE===',
        'SESSIONS:8',
        '===END===',
      ].join('\n'),
    };
  },
};

const live = createLiveSockets({ sessions: storage.login.sessions, clock });
const app = createApp({
  backupProblem: () => null,
  ...storage,
  clock,
  logger,
  setupCode,
  publicOrigin: undefined,
  agentRuntime: fakeAgents.runtime,
  stopping: new AbortController().signal,
  machines,
  reviewEngine: fakeEngine.engine,
  reviewTools,
  ticketReader: fakeTickets.reader,
  live,
  isOnline: (machine) => device(machine.device).awake,
  hubUser: 'sam',
  calendarFeeds: createCalendarFeeds({ allowLocal: true }),
  mcpAddresses() {
    const address = `${server.url.origin}/mcp`;
    return { here: address, elsewhere: address };
  },
  webRoot: new URL('../apps/web/dist', import.meta.url).pathname,
  openForge: (connection) =>
    connection.service === 'github'
      ? createGithub({ token: connection.token, baseUrl: github.url.origin, pauseMs: 0 })
      : createGitlab({ token: connection.token, address: gitlab.url.origin, settleMs: 0 }),
  openIssueTracker() {
    throw new Error('Jira is not used here');
  },
});

type Service = keyof typeof worlds;
type MergeChanges = Parameters<typeof copies.setMerge>[0];
type Request = { at: string; reviewer?: string };
type Note = Parameters<typeof addNote>[1] & { place: Place; body: string };

export type Command = { service: Service } & (
  | { do: 'add'; change: Partial<WorldChange>; request?: Request; notes?: Note[] }
  | { do: 'change'; number: number; values: Partial<WorldChange> }
  | { do: 'request'; number: number; request: Request }
  | { do: 'note'; number: number; note: Note }
  | { do: 'file'; repository: string; commit: string; path: string; text: string }
  | { do: 'set'; values: Partial<Pick<ForgeWorld, 'outage' | 'teams' | 'listsOrganizations'>> }
  /** Of the requests that write. Only for GitLab, as GitHub is written to with GraphQL. */
  | { do: 'lose'; after: number; carriedOut: boolean }
  | { do: 'find'; number: number; findings: Partial<NewFinding>[] }
  | { do: 'published'; number: number }
  | { do: 'ai_plan'; review?: FakeReviewPlan; followUp?: FakeFollowUpPlan }
  | { do: 'ai_release' }
  | { do: 'ai_expire_sessions' }
  | { do: 'review_requests' }
  | { do: 'review_tools'; machine: string; found?: FoundTool[]; fail?: boolean }
  | { do: 'review_models'; tool: ReviewTool; models?: ReviewModel[]; fail?: string | null }
  | { do: 'machine_online'; machine: string; online: boolean }
  | { do: 'ticket'; ticket: TicketDetail }
  | { do: 'repo_on_machine'; machine: string; path: string; remote: string | null }
  | {
      do: 'agent';
      id: string;
      seen?: Partial<SeenAgent>;
      question?: AgentQuestion;
      /** Asked right after it, in the same turn. */
      later?: AgentQuestion[];
      lines?: string[];
    }
  /** What a command opens or, for a string, only writes, and what the project added. */
  | {
      do: 'agent_commands';
      opens?: Record<string, string | (Pick<AgentQuestion, 'text'> & Partial<AgentQuestion>)>;
      added?: AgentCommand[];
    }
  | { do: 'agent_told'; id: string }
  | { do: 'agent_says'; id: string; items: ConversationItem[] }
  | { do: 'agent_details'; id: string; details: SessionDetails }
  | { do: 'agent_shell_output'; id: string; shellId: string; output: string; cut?: boolean }
  | {
      do: 'agent_subagent';
      id: string;
      subagentId: string;
      items: ConversationItem[];
      telemetry?: SessionTelemetry | null;
    }
  | { do: 'agent_unreadable'; id: string }
  | { do: 'agent_reading'; ms: number; parts?: number }
  | {
      do: 'agent_outside';
      workspaceId: string;
      terminal: string;
      seen: Partial<SeenAgent>;
      items?: ConversationItem[];
    }
  | { do: 'agent_ends'; id: string }
  | { do: 'agent_files'; folder: string; work: Partial<FakeWork> }
  /** What git says about the branch of a change: where it is, what blocks it, how merged it is. */
  | {
      do: 'branch';
      name: string;
      folder?: string;
      blocked?: BranchProblem;
      /** Commits that are not on the remote. */
      ahead?: number;
      merge?: MergeChanges;
      conflicts?: ConflictedFiles;
    }
  | { do: 'laptop_sleeps'; asleep: boolean }
);

const control = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: async (request) => Response.json(run((await request.json()) as Command) ?? null),
});

function run(command: Command): unknown {
  const world = worlds[command.service];
  switch (command.do) {
    case 'add': {
      const { repository = 'acme/web' } = command.change;
      if (!world.repositories.has(repository)) {
        world.repositories.set(repository, { defaultBranch: 'main', files: new Map() });
      }
      const change = addWorldChange(world, command.change);
      if (command.request) ask(change, command.request);
      for (const note of command.notes ?? []) addNote(change, note);
      return { number: change.number, headCommit: change.headCommit };
    }
    case 'change':
      return void Object.assign(find(command), command.values);
    case 'request':
      return ask(find(command), command.request);
    case 'note':
      return void addNote(find(command), command.note);
    case 'file':
      return void world.repositories
        .get(command.repository)
        ?.files.set(`${command.commit}:${command.path}`, command.text);
    case 'set':
      return void Object.assign(world, { outage: undefined }, command.values);
    case 'lose': {
      const { after, carriedOut } = command;
      world.loseAnswer = { step: world.writes + after, carriedOut, of: 'writes' };
      return undefined;
    }
    case 'find':
      return saveFindings(find(command), command.findings);
    case 'published':
      return publishedBy(world, find(command));
    case 'ai_plan': {
      if (command.review !== undefined) fakeEngine.setReview(command.review);
      if (command.followUp !== undefined) fakeEngine.setFollowUp(command.followUp);
      return undefined;
    }
    case 'ai_release':
      return void fakeEngine.release();
    case 'ai_expire_sessions':
      return void fakeEngine.expireSessions();
    case 'review_requests':
      return fakeEngine.reviewRequests.map(({ machine, tool, model, effort }) => ({
        device: machine.device,
        tool,
        model,
        effort,
      }));
    case 'review_tools': {
      if (command.found !== undefined) foundByMachine.set(command.machine, command.found);
      if (command.fail !== undefined) findFailureByMachine.set(command.machine, command.fail);
      return undefined;
    }
    case 'review_models': {
      if (command.models !== undefined) modelsByTool.set(command.tool, command.models);
      if (command.fail === null) modelFailureByTool.delete(command.tool);
      else if (command.fail !== undefined) modelFailureByTool.set(command.tool, command.fail);
      return undefined;
    }
    case 'machine_online':
      device(command.machine).awake = command.online;
      return undefined;
    case 'ticket':
      return void fakeTickets.set(command.ticket);
    case 'agent':
      if (command.lines) fakeAgents.write(command.id, ...command.lines);
      if (!command.seen) return undefined;
      return fakeAgents.set(
        command.id,
        command.seen,
        command.question ?? null,
        ...(command.later ?? []),
      );
    case 'agent_commands':
      for (const [text, opened] of Object.entries(command.opens ?? {})) {
        fakeAgents.opens.set(text, opened);
      }
      return void fakeAgents.added.push(...(command.added ?? []));
    case 'agent_told': {
      const { prompts, typed, launch, size } = fakeAgents.agent(command.id);
      return { prompts, typed, size, launch };
    }
    case 'agent_says':
      return void fakeAgents.say(command.id, ...command.items);
    case 'agent_details':
      return void fakeAgents.setDetails(command.id, command.details);
    case 'agent_shell_output':
      return void fakeAgents.setShellOutput(
        command.id,
        command.shellId,
        command.output,
        command.cut,
      );
    case 'agent_subagent':
      return void fakeAgents.setSubagentConversation(
        command.id,
        command.subagentId,
        command.items,
        command.telemetry ?? null,
      );
    case 'agent_reading':
      return void fakeAgents.setReadTime(command.ms, command.parts);
    case 'agent_unreadable':
      return void fakeAgents.hideConversation(command.id);
    case 'agent_outside': {
      const [machine] = storage.contexts.open(command.workspaceId).machines.list();
      if (!machine) throw new Error('This workspace has no machine');
      return void fakeAgents.addOutside(machine, command.terminal, command.seen, command.items);
    }
    case 'agent_ends':
      return void fakeAgents.end(command.id);
    case 'agent_files':
      return void Object.assign(copies.work(command.folder), command.work);
    case 'branch':
      if (command.folder) copies.folders.set(command.name, command.folder);
      copies.block(command.blocked);
      copies.setAhead(command.ahead ?? 0);
      copies.setMerge(command.merge ?? {});
      if (command.conflicts) copies.setConflicts(command.conflicts);
      return undefined;
    case 'laptop_sleeps':
      return void fakeAgents.setUnreachable('laptop', command.asleep ? 'no_answer' : undefined);
    case 'repo_on_machine':
      return void device(command.machine).repositories.push({
        path: command.path,
        remote: command.remote,
        branch: 'main',
      });
  }
}

function find({ service, number }: { service: Service; number: number }): WorldChange {
  const change = worlds[service].changes.find((candidate) => candidate.number === number);
  if (!change) throw new Error(`There is no change ${number}`);
  return change;
}

function ask(change: WorldChange, { at, reviewer = 'sam' }: Request): void {
  requestReview(change, reviewer, at);
}

/** As an AI review does. The change must have been opened in the hub. */
function saveFindings({ repository, number }: WorldChange, findings: Partial<NewFinding>[]): void {
  for (const { id } of storage.workspaces.list()) {
    const workspace = storage.contexts.open(id);
    const change = workspace.changes
      .list()
      .find(({ listed }) => listed.repository === repository && listed.number === number);
    const commit = change && workspace.details.find(change.id)?.detail.headCommit;
    if (!commit) continue;
    const complete = findings.map((finding) => ({
      place: { kind: 'change' } as const,
      severity: 'critical' as const,
      text: 'A finding',
      explanation: null,
      evidence: null,
      suggestion: null,
      possibleDuplicateOf: null,
      ...finding,
    }));
    const added = addFindings(workspace, clock, change.id, commit, complete);
    if (!added.ok) throw new Error(added.problem.message);
  }
}

const server = serve({ host, port, logger, live, fetch: app.fetch });
logger.info({ url: server.url.origin, control: control.url.origin }, 'hub listening');
logger.warn({ setupCode }, 'open the hub in a browser and enter this setup code');
