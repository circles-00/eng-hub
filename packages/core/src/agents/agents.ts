import {
  type Agent,
  type AgentCommand,
  type AgentEvent,
  type AgentPermissions,
  type AgentPrPolicy,
  type AgentQuestion,
  type AgentSettings,
  type AgentSource,
  type AgentTool,
  type AgentWorkMode,
  type AuditAction,
  agentTools,
  type ConversationItem,
  defaultAgentDefaults,
  detailIdPattern,
  largestAttachment,
  longestPrompt,
  type Project,
  type SessionTelemetry,
  typedText,
  unknownCommand,
  whyLeftOut,
} from '@eng/contracts';
import { bringLibrary, type LibraryServices, libraryFolder, notGiven } from '../library/sync';
import { folderOnMachine, isSameAccount, placeOnMachine } from '../machines/machines';
import { noSuchMachine } from '../machines/problems';
import { forgetAgentToken, renewAgentToken } from '../mcp/connections';
import { newId } from '../new-id';
import type {
  AgentHost,
  AgentProblem,
  AgentResult,
  AgentRuntime,
  AgentSetup,
  AgentSighting,
  AgentTerminal,
  ConversationSighting,
  FollowedConversation,
  SeenAgent,
  TerminalScreen,
  TerminalSize,
} from '../ports/agent-runtime';
import type { MachineAccess } from '../ports/machine-access';
import type { StoredAgent, StoredComments, StoredMachine } from '../ports/records';
import type { GitProblem, WorktreeStart } from '../ports/working-copies';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { findChange } from '../reviews/change-state';
import { noSuchProject } from '../reviews/projects';
import {
  type BranchSource,
  commentsOf,
  type FolderInUse,
  findBranchChange,
  isOnBranch,
  refusedByBranch,
  refuseSecond,
  wantedBranch,
} from './change-branch';
import { agentProblemText, describeAgent, findAgent, noSuchAgent } from './describe-agent';
import { chosenGuidelines, guidelinesFor, standingRuleFor } from './guidelines';
import {
  createOutsideAgents,
  isOutsideId,
  type OtherWorkspaces,
  type ViewedConversation,
} from './outside-agents';
import { type PictureType, pictureType } from './picture-type';
import { findProjectOfAgent } from './project-of-agent';
import { findFindings } from './propose-agent';
import { createWaitingPrompts } from './waiting-prompts';

export interface AgentServices extends LibraryServices {
  runtime: AgentRuntime;
  /** For telling whether a session belongs to another workspace. */
  otherWorkspaces: OtherWorkspaces;
  /** Tells the open pages of a workspace, and whoever passes news on to the user elsewhere. */
  publish: (workspaceId: string, event: AgentEvent) => void;
  onError: (error: unknown) => void;
  /** Where a machine reaches the hub's tools. Null when it can't. */
  toolsAddress: (machine: StoredMachine) => string | null;
}

export interface WantedAgent {
  source: AgentSource;
  projectId: string | null;
  directory?: string | undefined;
  machineId: string;
  worktree: boolean;
  tool: AgentTool;
  model: string | null;
  permissions: AgentPermissions;
  prompt: string;
  workMode?: AgentWorkMode | undefined;
  prPolicy?: AgentPrPolicy | undefined;
}

interface Watched {
  workspace: WorkspaceContext;
  last: AgentSighting | undefined;
  stop: () => void;
}

/** Whoever shows a conversation, and what it was last told about. */
interface Follower {
  refresh(): void;
}

const longestTitle = 100;

/** The agents of all workspaces, and what the hub does to know how they are. */
export function createAgents(services: AgentServices) {
  const { runtime, machines, clock, publish, onError } = services;
  /** By workspace and machine, for as long as agents run there. */
  const watched = new Map<string, Watched>();
  /** Agents whose steps of starting are under way. */
  const starting = new Map<string, Promise<void>>();
  /** How many pages show an agent now. */
  const looking = new Map<string, number>();

  const followers = new Map<string, Set<Follower>>();
  const now = () => clock.now().toISOString();
  const outside = createOutsideAgents({
    ...services,
    waitingFor: (workspace, id) => waiting.of(workspace, id),
    publish(workspaceId, event) {
      publish(workspaceId, event);
      refreshFollowers(event.type === 'agent' ? event.agent.id : event.agentId);
    },
    tend: (workspace, id) => waiting.tend(workspace, id),
  });
  const waiting = createWaitingPrompts({
    onError,
    reach(workspace, id) {
      const reached = reach(workspace, id);
      if (!reached.ok) return reached;
      const { host, name, machine, isRunning } = reached.value;
      const notRunning = { kind: 'not_running' } as const;
      return done({
        prompt: async (text) =>
          isRunning ? runtime.prompt(host, name, text) : { ok: false, problem: notRunning },
        steer: async (texts) =>
          isRunning ? runtime.steer(host, name, texts) : { taken: 0, problem: notRunning },
        refuse: (problem) => refusedByRuntime(problem, machine),
      });
    },
    stateOf(workspace, id) {
      if (isOutsideId(id) ? outside.isGone(workspace, id) : !workspace.agents.find(id)) {
        return 'gone';
      }
      return viewConversation(workspace, id).activity === 'waiting' ? 'waiting' : 'busy';
    },
    changed(workspace, id) {
      if (isOutsideId(id)) outside.refresh(workspace, id);
      else change(workspace, id, {});
    },
    sent: (workspace, id, text) => record(workspace, id, 'agent_prompted', titleOf(text)),
  });
  const keyOf = (workspace: WorkspaceContext, machineId: string) => `${workspace.id}/${machineId}`;

  function describe(workspace: WorkspaceContext, agent: StoredAgent): Agent {
    const last = watched.get(keyOf(workspace, agent.machineId))?.last;
    return describeAgent(
      agent,
      last?.ok !== false && workspace.machines.find(agent.machineId) !== undefined,
      waiting.of(workspace, agent.id),
    );
  }

  /** Saves what changed and tells about it. Undefined when the agent was removed meanwhile. */
  function change(
    workspace: WorkspaceContext,
    id: string,
    changes: Partial<StoredAgent>,
    news: 'needs_you' | 'finished' | null = null,
  ): StoredAgent | undefined {
    const before = workspace.agents.find(id);
    if (!before) return undefined;
    const after = { ...before, ...changes };
    const isOther = describe(workspace, before).state !== describe(workspace, after).state;
    if (isOther) after.changedAt = now();
    workspace.agents.save(after);
    publish(workspace.id, { type: 'agent', agent: describe(workspace, after), news });
    refreshFollowers(id);
    return after;
  }

  function hostOn(workspace: WorkspaceContext, machine: StoredMachine): AgentHost {
    return { machine, session: placeOnMachine(workspace, machine).session };
  }

  function watch(workspace: WorkspaceContext, machine: StoredMachine): void {
    const key = keyOf(workspace, machine.id);
    if (watched.has(key)) return;
    const entry: Watched = { workspace, last: undefined, stop: () => {} };
    watched.set(key, entry);
    const { stop } = runtime.watch(hostOn(workspace, machine), (sighting) => {
      try {
        see(entry, machine.id, sighting);
      } catch (error) {
        onError(error);
      }
    });
    entry.stop = stop;
  }

  function unwatchIfDone(workspace: WorkspaceContext, machineId: string): void {
    const isNeeded = workspace.agents
      .list()
      .some((agent) => agent.machineId === machineId && agent.phase !== 'stopped');
    if (isNeeded) return;
    const key = keyOf(workspace, machineId);
    watched.get(key)?.stop();
    watched.delete(key);
  }

  function see(entry: Watched, machineId: string, sighting: AgentSighting): void {
    const { workspace } = entry;
    const wasReachable = entry.last?.ok !== false;
    const agents = workspace.agents.list().filter((agent) => agent.machineId === machineId);
    entry.last = sighting;
    if (!sighting.ok) {
      if (wasReachable)
        for (const { id, phase } of agents) if (phase === 'running') change(workspace, id, {});
      return;
    }
    for (const agent of agents) {
      // Also while the hub ends it to start it again: what is seen then is the one that ends.
      if (starting.has(agent.id) || agent.phase === 'starting') continue;
      seeAgent(workspace, agent, sighting.agents.get(agent.id), !wasReachable);
    }
    unwatchIfDone(workspace, machineId);
  }

  function seeAgent(
    workspace: WorkspaceContext,
    agent: StoredAgent,
    now: SeenAgent | undefined,
    wasOffline = false,
  ): void {
    const { id, seen: before } = agent;
    if (!now) {
      if (agent.phase === 'running') {
        change(workspace, id, { phase: 'stopped', seen: null, unread: false });
      }
      return;
    }
    const { activity, turn, doing } = now;
    const seen = { activity, turn, doing };
    // It begins another one when the user clears it.
    const conversation = now.conversation?.id ?? agent.conversation;
    const isRunning = agent.phase === 'running';
    const isSame = isRunning && conversation === agent.conversation && Bun.deepEquals(before, seen);
    if (isSame && !wasOffline) return;
    const isNewTurn = before?.turn !== seen.turn;
    // It may have worked and finished between two looks.
    const finished =
      isNewTurn && before !== null && seen.activity === 'waiting' && before.activity !== 'asking';
    const asks = seen.activity === 'asking' && (isNewTurn || before?.activity !== 'asking');
    const isElsewhere = !looking.has(id);
    const news = asks ? 'needs_you' : finished ? 'finished' : null;
    const unread =
      seen.activity === 'waiting' && isElsewhere && (finished || (agent.unread && !isNewTurn));
    // It runs although the hub thought otherwise, as after a restart in the middle of starting it.
    const recovered = isRunning ? {} : { phase: 'running' as const, step: null, problem: null };
    change(workspace, id, { ...recovered, seen, unread, conversation }, isElsewhere ? news : null);
    if (activity === 'waiting') waiting.tend(workspace, id);
  }

  /** Goes through the steps. Each is checked first, because the user may have stopped it. */
  async function prepare(workspace: WorkspaceContext, id: string): Promise<Result<void>> {
    const step = (text: string) => {
      const agent = workspace.agents.find(id);
      if (agent?.phase !== 'starting') return undefined;
      return change(workspace, id, { step: text });
    };
    const stopped = done(undefined);

    let agent = step('Sending rules and skills');
    if (!agent) return stopped;
    const machine = workspace.machines.find(agent.machineId);
    if (!machine) return noSuchMachine();
    if (agent.projectId === null && !agent.work) {
      const located = await locate(workspace, machine, agent);
      if (!located.ok) return located;
      agent = change(workspace, id, located.value) ?? agent;
    }
    const projectId = findProjectOfAgent(workspace, agent)?.id ?? null;
    const brought = await bringLibrary(workspace, services, machine.id, projectId);
    if (!brought.ok) return brought;

    if (!agent.work) {
      agent = step(
        isOnBranch(agent.source)
          ? 'Opening the branch'
          : agent.worktree
            ? 'Making its worktree'
            : 'Looking at the folder',
      );
      if (!agent) return stopped;
      const { checkout, worktree } = agent;
      if (isOnBranch(agent.source)) {
        const opened = await openBranch(workspace, machine, agent, agent.source);
        if (!opened.ok) return opened;
        change(workspace, id, opened.value);
      } else if (worktree) {
        const made = await machines.workingCopies.add(machine, { checkout, ...worktree });
        if (!made.ok) return refusedByGit(made.problem, machine);
        const { folder, commit, stale } = made.value;
        const problem = stale
          ? `The newest ${worktree.from.branch} could not be fetched on ${machine.device}, so it started from the one that was there.`
          : null;
        // Kept even if it was stopped meanwhile, so that removing the agent finds the worktree.
        change(workspace, id, { work: { folder, base: commit }, problem });
      } else {
        const head = await machines.workingCopies.head(machine, checkout);
        if (head.ok) {
          change(workspace, id, { work: { folder: checkout, base: head.value } });
        } else if (
          agent.projectId === null &&
          head.problem.kind === 'git' &&
          !/does not exist/i.test(head.problem.message)
        ) {
          // A standalone directory need not be a Git repository (e.g. `~` or a parent workspace folder).
          change(workspace, id, { work: { folder: checkout, base: '' } });
        } else {
          return refusedByGit(head.problem, machine);
        }
      }
    }

    const checked = await checkBranch(workspace, machine, agent);
    if (!checked.ok) return checked;

    const starting = `Starting ${agentTools[agent.tool].name}`;
    agent = step(starting);
    if (!agent?.work) return stopped;
    const host = hostOn(workspace, machine);
    if (agent.startedEarlier && agent.conversation) {
      const ended = await runtime.endEarlier(machine, agent.conversation);
      if (!ended.ok) return refusedByRuntime(ended.problem, machine);
      change(workspace, id, { startedEarlier: false });
    }
    const { folder: workspaceFolder, claudeFolder } = placeOnMachine(workspace, machine);
    const library = `${workspaceFolder}/${libraryFolder(projectId)}`;
    change(workspace, id, { library });
    const address = agentTools[agent.tool].getsHubTools ? services.toolsAddress(machine) : null;
    if (address === null) forgetAgentToken(workspace, id);
    const started = await runtime.start(host, {
      agentId: id,
      tool: agent.tool,
      conversation: agent.conversation,
      prompt: agent.prompt,
      permissions: agent.permissions,
      model: agent.model,
      folder: agent.work.folder,
      workspaceFolder,
      library,
      claudeFolder,
      staysLocal:
        agent.source.kind === 'conflicts' ||
        (agent.source.kind === 'comments' && agent.prPolicy === 'commit_only'),
      standingRule: standingRuleFor(agent),
      hubTools:
        address === null ? null : { address, token: renewAgentToken(workspace, clock, agent) },
    });
    if (!started.ok) return refusedByRuntime(started.problem, machine);
    if (!step(starting)) {
      await runtime.stop(host, id);
      return stopped;
    }
    const missing = notGiven(workspace, services.shared, projectId, agent.tool);
    const problem = [agent.problem, missing].filter(Boolean).join(' ') || null;
    change(workspace, id, { phase: 'running', step: null, seen: null, problem });
    return done(undefined);
  }

  /** Whose folder it is. A worktree needs a repository, and the user's folder need not be one. */
  async function locate(
    workspace: WorkspaceContext,
    machine: StoredMachine,
    { checkout, worktree, source, problem }: StoredAgent,
  ): Promise<Result<Pick<StoredAgent, 'projectId' | 'repository' | 'worktree' | 'problem'>>> {
    const candidates = workspace.projects.list().flatMap((project) => {
      const folder = project.checkouts[machine.id];
      return folder ? [{ project, folder }] : [];
    });
    const folders = candidates.map(({ folder }) => folder);
    const located = await machines.workingCopies.locate(machine, checkout, folders);
    if (!located.ok) return refusedByGit(located.problem, machine);
    const { isRepository, checkout: known } = located.value;
    const project = candidates.find(({ folder }) => folder === known)?.project;
    if (!isRepository && worktree && source.kind !== 'findings') {
      return done({
        ...{ projectId: null, repository: null, worktree: null },
        problem: `${checkout} is no Git repository, so it works in that folder itself and not in a worktree.`,
      });
    }
    return done({
      projectId: project?.id ?? null,
      repository: project?.repository ?? null,
      worktree:
        project && worktree && source.kind !== 'findings'
          ? { ...worktree, from: { branch: project.baseBranch, commit: null } }
          : worktree,
      problem,
    });
  }

  /** The branch of a change, where it is or in a worktree. It may be different by now. */
  async function openBranch(
    workspace: WorkspaceContext,
    machine: StoredMachine,
    { checkout, worktree }: StoredAgent,
    source: BranchSource,
  ): Promise<Result<Pick<StoredAgent, 'work' | 'worktree'>>> {
    const found = findBranchChange(workspace, source);
    if (!found.ok) return found;
    if (!worktree) throw new Error('An agent on a branch begins with a place for a worktree');
    const inUse = await foldersInUse(workspace, machine);
    const wanted = wantedBranch(source, found.value.listed, checkout, inUse);
    const { place } = worktree;
    const opened = await machines.branches.open(machine, { ...wanted, place });
    if (!opened.ok) return refusedByGit(opened.problem, machine);
    if (!opened.value.ok) return refusedByBranch(opened.value.problem, wanted, machine, inUse);
    const { folder, commit, targetCommit, isNew } = opened.value;
    // Without a worktree of its own, removing the agent touches no folder.
    return done({
      work: { folder, base: commit, ...(targetCommit && { targetCommit }) },
      worktree: isNew ? worktree : null,
    });
  }

  /**
   * An agent on the branch of a change goes on in a folder of the user. Since it stopped, somebody
   * else may work there, or have put another branch there.
   */
  async function checkBranch(
    workspace: WorkspaceContext,
    machine: StoredMachine,
    { id, checkout, work, source }: StoredAgent,
  ): Promise<Result<void>> {
    if (!work || !isOnBranch(source)) return done(undefined);
    const change = findChange(workspace, source.changeId);
    if (!change.ok) return change;
    const { sourceBranch: branch, targetBranch: target } = change.value.listed;
    const inUse = await foldersInUse(workspace, machine, id);
    const folders = inUse.map(({ folder }) => folder);
    const wanted = { checkout, folder: work.folder, branch, inUse: folders };
    const checked = await machines.branches.check(machine, wanted);
    if (!checked.ok) return refusedByGit(checked.problem, machine);
    if (!checked.value) return done(undefined);
    return refusedByBranch(checked.value, { checkout, branch, target }, machine, inUse);
  }

  /** Where agents are open on a machine, also those of other workspaces and of nobody. */
  async function foldersInUse(
    workspace: WorkspaceContext,
    machine: StoredMachine,
    exceptId?: string,
  ): Promise<FolderInUse[]> {
    const elsewhere = await outside.foldersOn(workspace, machine);
    const openOn = ({ agents }: WorkspaceContext, machineId: string) =>
      agents
        .list()
        .filter((agent) => agent.machineId === machineId && agent.phase !== 'stopped')
        .flatMap(({ id, work, title }) =>
          work && id !== exceptId ? [{ ...work, title, id }] : [],
        );
    const others = (services.otherWorkspaces(workspace.id) ?? []).flatMap((other) =>
      other.machines
        .list()
        .filter((each) => isSameAccount(each, machine))
        .flatMap((each) => openOn(other, each.id)),
    );
    return [
      ...openOn(workspace, machine.id).map(({ folder, title, id }) => ({
        ...{ folder, title, agentId: id },
      })),
      ...others.map(({ folder }) => ({ folder, title: null })),
      ...elsewhere.map((folder) => ({ folder, title: null })),
    ];
  }

  function launch(
    workspace: WorkspaceContext,
    machine: StoredMachine,
    id: string,
    action: 'agent_started' | 'agent_continued',
  ): void {
    const work = Promise.resolve().then(async () => {
      let result: Result<void>;
      try {
        result = await prepare(workspace, id);
      } catch (error) {
        onError(error);
        result = refused('internal', 'Something went wrong in the hub. Its log says what.');
      }
      const agent = workspace.agents.find(id);
      starting.delete(id);
      if (!agent) return;
      const subject = subjectOf(agent);
      if (!result.ok) {
        const problem = result.problem.message;
        change(workspace, id, { phase: 'stopped', step: null, problem });
        workspace.audit.record('agent_not_started', subject);
        unwatchIfDone(workspace, machine.id);
        return;
      }
      if (agent.phase !== 'running') return;
      workspace.audit.record(action, subject);
      watch(workspace, machine);
      // What was seen of it while it was still starting is told only once.
      const last = watched.get(keyOf(workspace, machine.id))?.last;
      const seen = last?.ok ? last.agents.get(id) : undefined;
      if (seen) seeAgent(workspace, agent, seen);
    });
    starting.set(id, work);
    work.catch(onError);
  }

  /** One of the hub that is there, on a machine that still is too. */
  function reachOwn(workspace: WorkspaceContext, id: string) {
    const agent = findAgent(workspace, id);
    if (!agent.ok) return agent;
    const machine = workspace.machines.find(agent.value.machineId);
    if (!machine) return noSuchMachine();
    return done({ agent: agent.value, machine, host: hostOn(workspace, machine) });
  }

  /** Also one that was started elsewhere. `name` is what its runner knows it by. */
  function reach(workspace: WorkspaceContext, id: string) {
    if (isOutsideId(id)) return outside.reach(workspace, id);
    const own = reachOwn(workspace, id);
    if (!own.ok) return own;
    const { agent, machine, host } = own.value;
    return done({ machine, host, name: id, isRunning: agent.phase === 'running' });
  }

  /** Where its conversation is, and what it does now. */
  function viewConversation(workspace: WorkspaceContext, id: string): ViewedConversation {
    if (isOutsideId(id)) return outside.viewConversation(workspace, id);
    const own = reachOwn(workspace, id);
    if (!own.ok) return { place: null, activity: 'ended', isMissing: true };
    const { agent, machine } = own.value;
    const { phase, seen, conversation, tool, work } = agent;
    const { claudeFolder } = placeOnMachine(workspace, machine);
    return {
      machine,
      place:
        conversation && work ? { tool, id: conversation, folder: work.folder, claudeFolder } : null,
      activity: phase === 'stopped' ? 'ended' : (seen?.activity ?? 'waiting'),
      isMissing: conversation === null && (seen?.turn ?? 0) > 0,
    };
  }

  /** What says how it is set up. Null while it has no folder yet. */
  function findSetup(
    workspace: WorkspaceContext,
    id: string,
  ): Result<{ machine: StoredMachine; setup: AgentSetup | null }> {
    const reached = reach(workspace, id);
    if (!reached.ok) return reached;
    const { machine } = reached.value;
    const agent = agents.read(workspace, id);
    if (!agent.ok) return agent;
    const { tool, folder, outside: isOutside } = agent.value;
    const { place } = viewConversation(workspace, id);
    const own = placeOnMachine(workspace, machine);
    return done({
      machine,
      setup: folder
        ? {
            ...{ tool, folder, conversation: place?.id ?? null },
            claudeFolder: isOutside ? (place?.claudeFolder ?? null) : own.claudeFolder,
            library: isOutside
              ? null
              : (workspace.agents.find(id)?.library ?? `${own.folder}/library`),
          }
        : null,
    });
  }

  async function readSettings(
    workspace: WorkspaceContext,
    id: string,
  ): Promise<Result<AgentSettings>> {
    const found = findSetup(workspace, id);
    if (!found.ok) return found;
    const { setup } = found.value;
    if (!setup) return done({ permissions: null, model: null });
    return ask(workspace, id, (host, name) => runtime.settings(host, name, setup));
  }

  function refreshFollowers(id: string): void {
    for (const { refresh } of followers.get(id) ?? []) refresh();
  }

  /** Does something with an agent that runs. */
  async function ask<Value>(
    workspace: WorkspaceContext,
    id: string,
    work: (host: AgentHost, name: string) => Promise<AgentResult<Value>>,
  ): Promise<Result<Value>> {
    const reached = reach(workspace, id);
    if (!reached.ok) return reached;
    const { isRunning, name, host, machine } = reached.value;
    if (!isRunning) return refusedByRuntime({ kind: 'not_running' }, machine);
    const result = await work(host, name);
    return result.ok ? done(result.value) : refusedByRuntime(result.problem, machine);
  }

  /** Notes what the user did with an agent, if it is still there. */
  function record(
    workspace: WorkspaceContext,
    id: string,
    action: AuditAction,
    what?: string,
  ): void {
    const agent = workspace.agents.find(id);
    const subject = agent ? subjectOf(agent) : outside.subjectOf(workspace, id);
    if (subject) workspace.audit.record(action, what ? `${subject}: ${what}` : subject);
  }

  const agents = {
    foldersInUse,

    /** For when the hub starts: finds out how the agents are that ran before. */
    settle(workspace: WorkspaceContext): void {
      for (const agent of workspace.agents.list()) {
        if (agent.phase === 'stopped') continue;
        const machine = workspace.machines.find(agent.machineId);
        if (machine) watch(workspace, machine);
        if (agent.phase === 'starting') {
          const problem = 'The hub was restarted before this agent was ready. Continue it.';
          workspace.agents.save({ ...agent, phase: 'stopped', step: null, problem });
        }
      }
      waiting.settle(workspace);
    },

    /** Those of the hub. */
    list: (workspace: WorkspaceContext): Agent[] =>
      workspace.agents.list().map((agent) => describe(workspace, agent)),
    /** Also those that were started elsewhere. For a while after this, changes to them are told. */
    async listAll(workspace: WorkspaceContext): Promise<Agent[]> {
      const elsewhere = await outside.list(workspace);
      return [...agents.list(workspace), ...elsewhere];
    },
    read(workspace: WorkspaceContext, id: string): Result<Agent> {
      if (isOutsideId(id)) return outside.read(workspace, id);
      const agent = findAgent(workspace, id);
      return agent.ok ? done(describe(workspace, agent.value)) : agent;
    },

    start(workspace: WorkspaceContext, wanted: WantedAgent): Result<Agent> {
      const { source, machineId, permissions, prompt, tool, model } = wanted;
      if (!agentTools[tool].permissions.includes(permissions)) return notOffered(tool);
      if (isShellCommand(prompt)) return noShellCommands();
      // Analysing offers no choice about pushing, so there is none.
      const prPolicy =
        (wanted.workMode === 'work' && guidelinesFor(source) && wanted.prPolicy) ||
        defaultAgentDefaults.prPolicy;
      const guidelines = chosenGuidelines(source, wanted.workMode, prPolicy);
      const told = [prompt, guidelines].filter(Boolean).join('\n\n');
      if (told.length > longestPrompt) {
        const extra = told.length - longestPrompt;
        return refused('invalid', `This prompt is ${extra} characters too long. Shorten it.`);
      }
      const reason = whyLeftOut(tool, prompt);
      if (reason) return refused('invalid', reason);
      const machine = workspace.machines.find(machineId);
      if (!machine) return noSuchMachine();

      const project = wanted.projectId !== null ? workspace.projects.find(wanted.projectId) : null;
      if (wanted.projectId !== null && !project) return noSuchProject();
      if (source.kind === 'project' && (!project || source.projectId !== project.id)) {
        return noSuchProject();
      }

      let checkout: string;
      let repository: string | null;
      let baseBranch = 'HEAD';
      if (project) {
        const knownCheckout = project.checkouts[machineId];
        if (!knownCheckout) return noCheckout(project, machine);
        checkout = knownCheckout;
        repository = project.repository;
        baseBranch = project.baseBranch;
      } else {
        const dir = wanted.directory?.trim();
        if (!dir) return refused('invalid', 'Choose a directory or a project.');
        checkout = dir;
        // Looked up on the machine while it starts, because the path can be written in many ways.
        repository = null;
      }

      let from: WorktreeStart = {
        branch: baseBranch,
        commit: null,
      };
      if (source.kind === 'findings') {
        const found = findFindings(workspace, source);
        if (!found.ok) return found;
        const { sourceBranch, headCommit, number } = found.value.change.listed;
        from = { branch: sourceBranch, commit: headCommit, number };
      }
      const staysOnBranch = isOnBranch(source);
      if (staysOnBranch) {
        if (!project) return noSuchProject();
        const found = findBranchChange(workspace, source);
        if (!found.ok) return found;
        const second = refuseSecond(workspace, source);
        if (!second.ok) return second;
        if (wanted.workMode !== 'plan' && agentTools[tool].cannotCommit.includes(permissions))
          return cannotCommit(tool);
        const { sourceBranch, headCommit } = found.value.listed;
        from = { branch: sourceBranch, commit: headCommit };
      }
      const id = newId();
      const title = titleOf(prompt);
      const name = `${slugOf(title)}-${id.slice(0, 6)}`;
      const place = `${workspace.id}/worktrees/${name}`;
      const isApart = wanted.worktree || source.kind === 'findings' || staysOnBranch;
      const branch = staysOnBranch ? from.branch : `agent/${name}`;
      const at = now();
      const agent: StoredAgent = {
        id,
        title,
        prompt: told,
        tool,
        model,
        permissions,
        prPolicy,
        source,
        machineId,
        device: machine.device,
        repository,
        projectId: project?.id ?? null,
        checkout,
        worktree: isApart ? { branch, place, from, keepsBranch: staysOnBranch } : null,
        work: null,
        // Claude lets the hub name it, and then an agent that never answered can still go on.
        conversation: tool === 'claude' ? crypto.randomUUID() : null,
        startedEarlier: false,
        phase: 'starting',
        step: null,
        problem: null,
        seen: null,
        startedAt: at,
        changedAt: at,
        unread: false,
      };
      workspace.agents.save(agent);
      launch(workspace, machine, id, 'agent_started');
      return agents.read(workspace, id);
    },

    /** Goes on where it stopped. */
    continue(workspace: WorkspaceContext, id: string): Result<Agent> {
      const reached = reachOwn(workspace, id);
      if (!reached.ok) return reached;
      const { agent, machine } = reached.value;
      if (isShellCommand(agent.prompt)) return noShellCommands();
      if (agent.phase !== 'stopped' || starting.has(id)) {
        return refused('conflict', 'This agent is running already.');
      }
      if (isOnBranch(agent.source)) {
        const second = refuseSecond(workspace, agent.source);
        if (!second.ok) return second;
      }
      change(workspace, id, { phase: 'starting', problem: null, seen: null, unread: false });
      launch(workspace, machine, id, 'agent_continued');
      return agents.read(workspace, id);
    },

    /** No tool takes these while it runs in a way that can be checked, so it starts again. */
    async configure(
      workspace: WorkspaceContext,
      id: string,
      { model, permissions }: Pick<StoredAgent, 'model' | 'permissions'>,
    ): Promise<Result<Agent>> {
      if (isOutsideId(id)) {
        return refused(
          'conflict',
          'This session was started elsewhere, so the hub can’t start it again with this.',
        );
      }
      const reached = reachOwn(workspace, id);
      if (!reached.ok) return reached;
      const { agent, machine, host } = reached.value;
      if (!agentTools[agent.tool].permissions.includes(permissions)) return notOffered(agent.tool);
      if (isOnBranch(agent.source) && agentTools[agent.tool].cannotCommit.includes(permissions)) {
        return cannotCommit(agent.tool);
      }
      const isRunning = agent.phase === 'running';
      const isStarting = starting.has(id) || agent.phase === 'starting';
      if (isStarting || (isRunning && agent.seen?.activity !== 'waiting')) {
        return refused('conflict', 'It is at work. Stop what it does, or wait until it is done.');
      }
      if (isRunning) {
        change(workspace, id, { phase: 'starting', seen: null, problem: null });
        const stopped = await runtime.stop(host, id);
        if (!stopped.ok) {
          change(workspace, id, { phase: 'running' });
          return refusedByRuntime(stopped.problem, machine);
        }
      }
      if (!change(workspace, id, { model, permissions })) return noSuchAgent();
      if (isRunning) launch(workspace, machine, id, 'agent_continued');
      return agents.read(workspace, id);
    },
    async stop(workspace: WorkspaceContext, id: string): Promise<Result<Agent>> {
      if (isOutsideId(id)) return outside.stop(workspace, id);
      const reached = reachOwn(workspace, id);
      if (!reached.ok) return reached;
      const { agent, host, machine } = reached.value;
      if (agent.startedEarlier && agent.conversation) {
        const ended = await runtime.endEarlier(machine, agent.conversation);
        if (!ended.ok) return refusedByRuntime(ended.problem, machine);
        // The problem was that it may still be at work.
        change(workspace, id, { startedEarlier: false, problem: null });
      }
      if (agent.phase === 'stopped' && !starting.has(id)) return agents.read(workspace, id);
      const ended = { phase: 'stopped', step: null, seen: null, unread: false } as const;
      if (starting.has(id)) {
        change(workspace, id, ended);
        await starting.get(id);
      }
      const stopped = await runtime.stop(host, id);
      if (!stopped.ok) return refusedByRuntime(stopped.problem, machine);
      if (!change(workspace, id, ended)) return noSuchAgent();
      workspace.audit.record('agent_stopped', subjectOf(agent));
      unwatchIfDone(workspace, agent.machineId);
      return agents.read(workspace, id);
    },

    /** Keeps it until the agent waits, unless it is for now. */
    async prompt(
      workspace: WorkspaceContext,
      id: string,
      wanted: { text: string; when: 'now' | 'in_turn'; promptId: string },
    ): Promise<Result<{ isWaiting: boolean; said: string | null }>> {
      const text = typedText(wanted.text);
      if (text === '') return refused('invalid', 'There is nothing to type in this prompt.');
      if (isShellCommand(text)) return noShellCommands();
      const agent = agents.read(workspace, id);
      if (!agent.ok) return agent;
      const { tool } = agent.value;
      const reason = whyLeftOut(tool, text);
      if (reason) return refused('invalid', reason);
      const command = unknownCommand(tool, text);
      if (command) {
        const known = await agents.commands(workspace, id);
        if (!known.ok) return known;
        if (!known.value.commands.some((each) => each.command === command)) {
          return notKnown(tool, command, known.value.problem);
        }
      }
      return waiting.send(workspace, id, { ...wanted, text });
    },
    /** Comments on a change, for one that is on its branch already. */
    async sendComments(
      workspace: WorkspaceContext,
      id: string,
      { text, promptId, ...comments }: StoredComments & { text: string; promptId: string },
    ): Promise<Result<{ done: true }>> {
      const { changeId } = comments;
      const found = findBranchChange(workspace, { kind: 'comments', changeId });
      if (!found.ok) return found;
      const own = findAgent(workspace, id);
      if (!own.ok) return own;
      if (own.value.phase === 'stopped') return refused('conflict', 'This agent has stopped.');
      const sent = await agents.prompt(workspace, id, { text, promptId, when: 'in_turn' });
      if (!sent.ok) return sent;
      const now = workspace.agents.find(id);
      if (!now) return noSuchAgent();
      const before = commentsOf(now);
      const isSame = before?.changeId === changeId;
      const threadIds = [...new Set([...(isSame ? before.threadIds : []), ...comments.threadIds])];
      change(workspace, id, { comments: { changeId, threadIds } });
      return done({ done: true });
    },
    async sendWaiting(workspace: WorkspaceContext, id: string, promptId: string | null) {
      const sent = await waiting.sendWaiting(workspace, id, promptId);
      return sent.ok ? done({ done: true as const }) : sent;
    },
    unsent: waiting.unsent,
    /** Also of a session that ended. */
    removeWaiting(workspace: WorkspaceContext, id: string, promptId: string) {
      const agent = agents.read(workspace, id);
      if (!agent.ok && !waiting.unsent(workspace).some((each) => each.id === promptId)) {
        return agent;
      }
      const removed = waiting.remove(workspace, id, promptId);
      return removed.ok ? done({ done: true as const }) : removed;
    },

    /** Those of the tool are there also when its machine does not answer. */
    async commands(
      workspace: WorkspaceContext,
      id: string,
    ): Promise<Result<{ commands: AgentCommand[]; problem: string | null }>> {
      const agent = agents.read(workspace, id);
      if (!agent.ok) return agent;
      const found = findSetup(workspace, id);
      if (!found.ok) return found;
      const { machine, setup } = found.value;
      const { tool } = agent.value;
      const own = Object.entries(agentTools[tool].commands).map(([command, does]) => ({
        ...{ command, does, from: 'tool' as const },
      }));
      const read = setup ? await runtime.commands(machine, setup) : null;
      const names = new Set(own.map(({ command }) => command));
      const more = read?.ok ? read.value.filter(({ command }) => !names.has(command)) : [];
      const offered = more.filter(({ command }) => !whyLeftOut(tool, command));
      return done({
        commands: [...offered.filter(({ from }) => from !== 'tool'), ...own].concat(
          offered.filter(({ from }) => from === 'tool'),
        ),
        problem: read?.ok === false ? agentProblemText(read.problem, machine) : null,
      });
    },

    readSettings,
    /** For one that the hub can't start again. It changes while it runs, and for this time only. */
    async permit(
      workspace: WorkspaceContext,
      id: string,
      permissions: AgentPermissions,
    ): Promise<Result<AgentSettings>> {
      const agent = agents.read(workspace, id);
      if (!agent.ok) return agent;
      const { tool, outside: isOutside } = agent.value;
      if (!isOutside) return refused('conflict', 'The hub started this one, and starts it again.');
      if (!agentTools[tool].permissions.includes(permissions)) return notOffered(tool);
      const changed = await ask(workspace, id, (host, name) =>
        runtime.permit(host, name, permissions),
      );
      if (!changed.ok) return changed;
      record(workspace, id, 'agent_permitted', permissions);
      return readSettings(workspace, id);
    },

    async interrupt(workspace: WorkspaceContext, id: string) {
      const ended = await ask(workspace, id, runtime.interrupt);
      if (!ended.ok) return ended;
      record(workspace, id, 'agent_interrupted');
      return done({ done: true as const });
    },

    async attach(
      workspace: WorkspaceContext,
      id: string,
      file: { name: string; content: Uint8Array },
    ): Promise<Result<{ path: string }>> {
      const put = await ask(workspace, id, (host, name) =>
        runtime.attach(host, name, attachmentsOf(workspace, id), file),
      );
      if (!put.ok) return put;
      record(workspace, id, 'agent_got_file', file.name);
      return done({ path: put.value });
    },

    /** A picture that was attached. Its type comes from what is in it, and not from its name. */
    async readPicture(
      workspace: WorkspaceContext,
      id: string,
      name: string,
    ): Promise<Result<{ type: PictureType; content: Uint8Array<ArrayBuffer> }>> {
      const reached = reach(workspace, id);
      if (!reached.ok) return reached;
      const { machine } = reached.value;
      const read = await runtime.readAttachment(machine, attachmentsOf(workspace, id), {
        ...{ name, largest: largestAttachment },
      });
      if (!read.ok) {
        return read.problem.kind === 'not_found'
          ? refused('not_found', `This picture is no longer on ${machine.device}.`)
          : refusedByRuntime(read.problem, machine);
      }
      const type = pictureType(read.value);
      return type
        ? done({ type, content: read.value })
        : refused('not_found', 'It is no picture that can be shown.');
    },

    async removeAttachments(workspace: WorkspaceContext, id: string): Promise<Result<void>> {
      const reached = reach(workspace, id);
      if (!reached.ok) return reached;
      const { machine } = reached.value;
      const removed = await runtime.removeAttachments(machine, attachmentsOf(workspace, id));
      return removed.ok ? done(undefined) : refusedByRuntime(removed.problem, machine);
    },

    question: (workspace: WorkspaceContext, id: string): Promise<Result<AgentQuestion | null>> =>
      ask(workspace, id, runtime.question),

    async answer(
      workspace: WorkspaceContext,
      id: string,
      answer: { questionId: string; key: string },
    ) {
      const pressed = await ask(workspace, id, (host, name) => runtime.answer(host, name, answer));
      if (!pressed.ok) return pressed;
      record(workspace, id, 'agent_answered', pressed.value);
      waiting.tend(workspace, id);
      return done({ done: true as const });
    },

    openTerminal: (
      workspace: WorkspaceContext,
      id: string,
      size: TerminalSize,
      onScreen: (screen: TerminalScreen) => void,
    ): Promise<Result<AgentTerminal>> =>
      ask(workspace, id, (host, name) => runtime.openTerminal(host, name, size, onScreen)),

    async readShellOutput(
      workspace: WorkspaceContext,
      id: string,
      shellId: string,
    ): Promise<Result<{ output: string; cut: boolean }>> {
      if (!detailIdPattern.test(shellId)) {
        return refused('not_found', 'That background shell is not in this conversation.');
      }
      const checked = agents.read(workspace, id);
      if (!checked.ok) return checked;
      const { machine, place } = viewConversation(workspace, id);
      if (!machine || !place) {
        return refused('conflict', 'This agent has no readable conversation yet.');
      }
      const read = await runtime.readShellOutput(machine, place, shellId);
      if (!read.ok) return refusedByRuntime(read.problem, machine);
      return done(read.value);
    },

    async stopShell(
      workspace: WorkspaceContext,
      id: string,
      shellId: string,
    ): Promise<Result<{ done: true }>> {
      if (!detailIdPattern.test(shellId)) {
        return refused('not_found', 'That background shell is not in this conversation.');
      }
      const checked = agents.read(workspace, id);
      if (!checked.ok) return checked;
      const { machine, place } = viewConversation(workspace, id);
      if (!machine || !place) {
        return refused('conflict', 'This agent has no readable conversation yet.');
      }
      const stopped = await runtime.stopShell(machine, place, shellId);
      if (!stopped.ok) return refusedByRuntime(stopped.problem, machine);
      record(workspace, id, 'agent_shell_stopped', shellId);
      return done({ done: true as const });
    },

    async readSubagent(
      workspace: WorkspaceContext,
      id: string,
      subagentId: string,
    ): Promise<Result<{ items: ConversationItem[]; telemetry: SessionTelemetry | null }>> {
      if (!detailIdPattern.test(subagentId)) {
        return refused('not_found', 'That subagent is not in this conversation.');
      }
      const checked = agents.read(workspace, id);
      if (!checked.ok) return checked;
      const { machine, place } = viewConversation(workspace, id);
      if (!machine || !place) {
        return refused('conflict', 'This agent has no readable conversation yet.');
      }
      const read = await runtime.readSubagent(machine, place, subagentId);
      if (!read.ok) return refusedByRuntime(read.problem, machine);
      return done(read.value);
    },

    /**
     * Tells what is said in it from now on, also when it begins another conversation. Undefined
     * while there is none, or none that can be found when `isMissing`. Returns how to stop.
     */
    follow(
      workspace: WorkspaceContext,
      id: string,
      tell: (sighting: ConversationSighting | undefined, isMissing: boolean) => void,
    ): () => void {
      let followed: FollowedConversation | undefined;
      let current: string | undefined;
      const follower: Follower = {
        refresh() {
          const { machine, place, activity, isMissing, isAway } = viewConversation(workspace, id);
          const next = JSON.stringify([place, isMissing, isAway]);
          if (next !== current) {
            current = next;
            followed?.stop();
            followed = undefined;
            if (machine && place) {
              followed = runtime.follow(machine, place, (sighting) => tell(sighting, false));
            } else {
              const away = isAway
                ? ({ ok: false, problem: { kind: 'machine', problem: 'no_answer' } } as const)
                : undefined;
              tell(away, isMissing);
            }
          }
          followed?.agentIs(activity);
        },
      };
      const others = followers.get(id) ?? new Set();
      followers.set(id, others.add(follower));
      follower.refresh();
      return () => {
        followed?.stop();
        others.delete(follower);
        if (others.size === 0) followers.delete(id);
      };
    },

    /** While someone looks at an agent, what it does is not news. Returns how to stop looking. */
    look(workspace: WorkspaceContext, id: string): () => void {
      looking.set(id, (looking.get(id) ?? 0) + 1);
      if (workspace.agents.find(id)?.unread) change(workspace, id, { unread: false });
      return () => {
        const others = (looking.get(id) ?? 1) - 1;
        if (others > 0) looking.set(id, others);
        else looking.delete(id);
      };
    },

    /** Takes it off the list, once nothing of it is left on the machine or reachable there. */
    forget(
      workspace: WorkspaceContext,
      agent: StoredAgent,
      action: 'agent_removed' | 'agent_forgotten',
    ): void {
      workspace.atomically(() => {
        workspace.agents.remove(agent.id);
        waiting.forget(workspace, agent.id);
        forgetAgentToken(workspace, agent.id);
        workspace.audit.record(action, subjectOf(agent));
      });
      publish(workspace.id, { type: 'agent_removed', agentId: agent.id });
      unwatchIfDone(workspace, agent.machineId);
    },

    close(): void {
      for (const { stop } of watched.values()) stop();
      watched.clear();
      waiting.close();
      outside.close();
    },
  };
  return agents;
}

export type Agents = ReturnType<typeof createAgents>;

/** From the home folder on its machine. */
const attachmentsOf = (workspace: WorkspaceContext, id: string) =>
  `${folderOnMachine(workspace)}/attachments/${id}`;

const subjectOf = ({ title, device, worktree }: StoredAgent) =>
  `${title} on ${device}${worktree ? `, ${worktree.branch}` : ''}`;

function titleOf(prompt: string): string {
  const [first = ''] = prompt.trim().split('\n');
  const line = first.replaceAll(/[\p{C}\s]+/gu, ' ').trim();
  return line.length > longestTitle ? `${line.slice(0, longestTitle - 1).trimEnd()}…` : line;
}

/** For the names of a branch and a folder. */
const slugOf = (title: string) =>
  title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replaceAll(/^-+|-+$/g, '') || 'work';

/** Claude and Codex run it at once, without asking and whatever they may do otherwise. */
const isShellCommand = (prompt: string) => /^[\p{C}\s]*!/u.test(prompt);

const noShellCommands = () =>
  refused(
    'invalid',
    'A prompt can’t start with “!”, because that runs a shell command without asking you. Type shell commands in the terminal.',
  );

function notKnown(tool: AgentTool, command: string, problem: string | null) {
  const { name } = agentTools[tool];
  return refused(
    problem ? 'unavailable' : 'invalid',
    problem
      ? `The hub could not check whether ${name} knows ${command}, so nothing was sent. ${problem}`
      : `The hub knows no command ${command}, and ${name} could run another one in its place, so nothing was sent. Check how it is written, or type it in the terminal.`,
  );
}

function notOffered(tool: AgentTool) {
  return refused('invalid', `${agentTools[tool].name} has no such way to work.`);
}

function cannotCommit(tool: AgentTool) {
  return refused(
    'invalid',
    `When ${agentTools[tool].name} decides by itself, it can’t commit, and here its work has to be committed. Choose another mode.`,
  );
}

export function noCheckout({ repository }: Project, { device }: StoredMachine) {
  return refused(
    'conflict',
    `The hub does not know where ${repository} is on ${device}. Set its folder under Machines.`,
  );
}

const unavailable = new Set<AgentProblem['kind']>([
  'machine',
  'no_runner',
  'no_tool',
  'not_isolated',
  'ended_at_once',
]);

export function refusedByRuntime(
  problem: AgentProblem,
  machine: Pick<MachineAccess, 'device' | 'login'>,
) {
  if (problem.kind === 'not_found') return refused('not_found', agentProblemText(problem, machine));
  return refused(
    unavailable.has(problem.kind) ? 'unavailable' : 'conflict',
    agentProblemText(problem, machine),
  );
}

export function refusedByGit(problem: GitProblem, machine: StoredMachine) {
  if (problem.kind === 'machine') return refusedByRuntime(problem, machine);
  return refused('unavailable', `Git on ${machine.device} said: ${problem.message}`);
}
