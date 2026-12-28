import { createApp } from '../apps/hub/src/app';
import { readConfig } from '../apps/hub/src/config';
import { createLiveSockets } from '../apps/hub/src/live/live-sockets';
import { createLogger } from '../apps/hub/src/logger';
import { openStorage } from '../apps/hub/src/open-storage';
import { serve } from '../apps/hub/src/serve';
import type { AgentQuestion, Place } from '../packages/contracts/src/index';
import {
  addFindings,
  type NewFinding,
  newId,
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
const { machines, device, copies } = createFakeMachines(['laptop']);
const fakeEngine = createFakeReviewEngine();
const fakeTickets = createFakeTicketReader();
const live = createLiveSockets({ sessions: storage.login.sessions, clock });
const app = createApp({
  ...storage,
  clock,
  logger,
  setupCode,
  publicOrigin: undefined,
  agentRuntime: fakeAgents.runtime,
  stopping: new AbortController().signal,
  machines,
  reviewEngine: fakeEngine.engine,
  ticketReader: fakeTickets.reader,
  live,
  isOnline: () => true,
  hubUser: 'sam',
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
type Request = { at: string; reviewer?: string };
type Note = { place: Place; body: string; author?: string };

export type Command = { service: Service } & (
  | { do: 'add'; change: Partial<WorldChange>; request?: Request; notes?: Note[] }
  | { do: 'change'; number: number; values: Partial<WorldChange> }
  | { do: 'request'; number: number; request: Request }
  | { do: 'note'; number: number; note: Note }
  | { do: 'file'; repository: string; commit: string; path: string; text: string }
  | { do: 'set'; values: Partial<Pick<ForgeWorld, 'outage' | 'teams'>> }
  /** Of the requests that write. Only for GitLab, as GitHub is written to with GraphQL. */
  | { do: 'lose'; after: number; carriedOut: boolean }
  | { do: 'find'; number: number; findings: Partial<NewFinding>[] }
  | { do: 'published'; number: number }
  | { do: 'ai_plan'; review?: FakeReviewPlan; followUp?: FakeFollowUpPlan }
  | { do: 'ai_release' }
  | { do: 'ai_expire_sessions' }
  | { do: 'ticket'; ticket: TicketDetail }
  | { do: 'repo_on_machine'; machine: string; path: string; remote: string | null }
  | {
      do: 'agent';
      id: string;
      seen?: Partial<SeenAgent>;
      question?: AgentQuestion;
      lines?: string[];
    }
  | { do: 'agent_told'; id: string }
  | { do: 'agent_ends'; id: string }
  | { do: 'agent_files'; folder: string; work: Partial<FakeWork> }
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
    case 'ticket':
      return void fakeTickets.set(command.ticket);
    case 'agent':
      if (command.lines) fakeAgents.write(command.id, ...command.lines);
      return command.seen && fakeAgents.set(command.id, command.seen, command.question ?? null);
    case 'agent_told': {
      const { prompts, typed, launch, terminal } = fakeAgents.agent(command.id);
      return { prompts, typed, permissions: launch.permissions, size: terminal?.size };
    }
    case 'agent_ends':
      return void fakeAgents.end(command.id);
    case 'agent_files':
      return void Object.assign(copies.work(command.folder), command.work);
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
