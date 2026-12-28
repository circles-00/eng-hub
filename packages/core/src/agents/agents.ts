import {
  type Agent,
  type AgentEvent,
  type AgentPermissions,
  type AgentQuestion,
  type AgentSource,
  type AgentTool,
  type AuditAction,
  agentTools,
  type Project,
} from '@eng/contracts';
import { type LibraryServices, notGiven, syncLibrary } from '../library/sync';
import { describeMachine, isSameAccount, placeOnMachine } from '../machines/machines';
import { noSuchMachine } from '../machines/problems';
import { newId } from '../new-id';
import type {
  AgentHost,
  AgentProblem,
  AgentResult,
  AgentRuntime,
  AgentSighting,
  AgentTerminal,
  ConversationSighting,
  FollowedConversation,
  SeenAgent,
  TerminalScreen,
  TerminalSize,
} from '../ports/agent-runtime';
import type { StoredAgent, StoredMachine } from '../ports/records';
import type { GitProblem } from '../ports/working-copies';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { findChange } from '../reviews/change-state';
import { noSuchProject } from '../reviews/projects';
import {
  type FolderInUse,
  findConflict,
  refusedByBranch,
  refuseSecond,
  wantedBranch,
} from './conflict-branch';
import { agentProblemText, describeAgent, findAgent, noSuchAgent } from './describe-agent';
import {
  createOutsideAgents,
  isOutsideId,
  type OtherWorkspaces,
  type ViewedConversation,
} from './outside-agents';
import { findFindings } from './propose-agent';

export interface AgentServices extends LibraryServices {
  runtime: AgentRuntime;
  /** For telling whether a session belongs to another workspace. */
  otherWorkspaces: OtherWorkspaces;
  /** Tells the open pages of a workspace, and whoever passes news on to the user elsewhere. */
  publish: (workspaceId: string, event: AgentEvent) => void;
  onError: (error: unknown) => void;
}

export interface WantedAgent {
  source: AgentSource;
  projectId: string;
  machineId: string;
  worktree: boolean;
  tool: AgentTool;
  model: string | null;
  permissions: AgentPermissions;
  prompt: string;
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
    publish(workspaceId, event) {
      publish(workspaceId, event);
      refreshFollowers(event.type === 'agent' ? event.agent.id : event.agentId);
    },
  });
  const keyOf = (workspace: WorkspaceContext, machineId: string) => `${workspace.id}/${machineId}`;

  function describe(workspace: WorkspaceContext, agent: StoredAgent): Agent {
    const last = watched.get(keyOf(workspace, agent.machineId))?.last;
    return describeAgent(
      agent,
      last?.ok !== false && workspace.machines.find(agent.machineId) !== undefined,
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
    if (!describeMachine(workspace, services, machine).library?.current) {
      const synced = await syncLibrary(workspace, services, machine.id);
      if (!synced.ok) return synced;
    }

    if (!agent.work) {
      const isForConflicts = agent.source.kind === 'conflicts';
      agent = step(
        isForConflicts
          ? 'Opening the branch'
          : agent.worktree
            ? 'Making its worktree'
            : 'Looking at the folder',
      );
      if (!agent) return stopped;
      const { checkout, worktree } = agent;
      if (agent.source.kind === 'conflicts') {
        const opened = await openBranch(workspace, machine, agent, agent.source.changeId);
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
        if (!head.ok) return refusedByGit(head.problem, machine);
        change(workspace, id, { work: { folder: checkout, base: head.value } });
      }
    }

    if (agent.source.kind === 'conflicts' && agent.work) {
      const checked = await checkBranch(workspace, machine, agent);
      if (!checked.ok) return checked;
    }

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
    const started = await runtime.start(host, {
      agentId: id,
      tool: agent.tool,
      conversation: agent.conversation,
      prompt: agent.prompt,
      permissions: agent.permissions,
      model: agent.model,
      folder: agent.work.folder,
      workspaceFolder,
      library: `${workspaceFolder}/library`,
      claudeFolder,
      staysLocal: agent.source.kind === 'conflicts',
    });
    if (!started.ok) return refusedByRuntime(started.problem, machine);
    if (!step(starting)) {
      await runtime.stop(host, id);
      return stopped;
    }
    const missing = notGiven(workspace, services.shared, agent.tool);
    const problem = [agent.problem, missing].filter(Boolean).join(' ') || null;
    change(workspace, id, { phase: 'running', step: null, seen: null, problem });
    return done(undefined);
  }

  /** The branch of a change, where it is or in a worktree. It may be different by now. */
  async function openBranch(
    workspace: WorkspaceContext,
    machine: StoredMachine,
    { checkout, worktree }: StoredAgent,
    changeId: string,
  ): Promise<Result<Pick<StoredAgent, 'work' | 'worktree'>>> {
    const found = findConflict(workspace, changeId);
    if (!found.ok) return found;
    if (!worktree) throw new Error('An agent for conflicts begins with a place for a worktree');
    const inUse = await foldersInUse(workspace, machine);
    const wanted = wantedBranch(found.value.listed, checkout, inUse);
    const { place } = worktree;
    const opened = await machines.branches.open(machine, { ...wanted, place });
    if (!opened.ok) return refusedByGit(opened.problem, machine);
    if (!opened.value.ok) return refusedByBranch(opened.value.problem, wanted, machine, inUse);
    const { folder, commit, targetCommit, isNew } = opened.value;
    // Without a worktree of its own, removing the agent touches no folder.
    return done({
      work: { folder, base: commit, targetCommit },
      worktree: isNew ? worktree : null,
    });
  }

  /** Since it stopped, somebody else may work in its folder, or have put another branch there. */
  async function checkBranch(
    workspace: WorkspaceContext,
    machine: StoredMachine,
    { id, checkout, work, source }: StoredAgent,
  ): Promise<Result<void>> {
    if (!work || source.kind !== 'conflicts') return done(undefined);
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
        .flatMap(({ id, work, title }) => (work && id !== exceptId ? [{ ...work, title }] : []));
    const others = (services.otherWorkspaces(workspace.id) ?? []).flatMap((other) =>
      other.machines
        .list()
        .filter((each) => isSameAccount(each, machine))
        .flatMap((each) => openOn(other, each.id)),
    );
    return [
      ...openOn(workspace, machine.id).map(({ folder, title }) => ({ folder, title })),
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
      const project = workspace.projects.find(wanted.projectId);
      if (!project) return noSuchProject();
      const machine = workspace.machines.find(machineId);
      if (!machine) return noSuchMachine();
      const checkout = project.checkouts[machineId];
      if (!checkout) return noCheckout(project, machine);
      let from: { branch: string; commit: string | null } = {
        branch: project.baseBranch,
        commit: null,
      };
      if (source.kind === 'project' && source.projectId !== project.id) return noSuchProject();
      if (source.kind === 'findings') {
        const found = findFindings(workspace, source);
        if (!found.ok) return found;
        const { sourceBranch, headCommit } = found.value.change.listed;
        from = { branch: sourceBranch, commit: headCommit };
      }
      const isForConflicts = source.kind === 'conflicts';
      if (isForConflicts) {
        const found = findConflict(workspace, source.changeId);
        if (!found.ok) return found;
        const second = refuseSecond(workspace, source.changeId);
        if (!second.ok) return second;
        if (agentTools[tool].cannotCommit.includes(permissions)) return cannotCommit(tool);
        const { sourceBranch, headCommit } = found.value.listed;
        from = { branch: sourceBranch, commit: headCommit };
      }
      const id = newId();
      const title = titleOf(prompt);
      const name = `${slugOf(title)}-${id.slice(0, 6)}`;
      const place = `${workspace.id}/worktrees/${name}`;
      const isApart = wanted.worktree || source.kind === 'findings' || isForConflicts;
      const branch = isForConflicts ? from.branch : `agent/${name}`;
      const at = now();
      const agent: StoredAgent = {
        id,
        title,
        prompt,
        tool,
        model,
        permissions,
        source,
        machineId,
        device: machine.device,
        repository: project.repository,
        checkout,
        worktree: isApart ? { branch, place, from, keepsBranch: isForConflicts } : null,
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
      if (agent.source.kind === 'conflicts') {
        const second = refuseSecond(workspace, agent.source.changeId);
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
          'This session was started elsewhere, so only its terminal can change this.',
        );
      }
      const reached = reachOwn(workspace, id);
      if (!reached.ok) return reached;
      const { agent, machine, host } = reached.value;
      if (!agentTools[agent.tool].permissions.includes(permissions)) return notOffered(agent.tool);
      if (
        agent.source.kind === 'conflicts' &&
        agentTools[agent.tool].cannotCommit.includes(permissions)
      ) {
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

    async prompt(workspace: WorkspaceContext, id: string, text: string) {
      if (isShellCommand(text)) return noShellCommands();
      const sent = await ask(workspace, id, (host, name) => runtime.prompt(host, name, text));
      if (!sent.ok) return sent;
      record(workspace, id, 'agent_prompted', titleOf(text));
      return done({ done: true as const });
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
      const put = await ask(workspace, id, (host, name) => runtime.attach(host, name, file));
      if (!put.ok) return put;
      record(workspace, id, 'agent_got_file', file.name);
      return done({ path: put.value });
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
      return done({ done: true as const });
    },

    openTerminal: (
      workspace: WorkspaceContext,
      id: string,
      size: TerminalSize,
      onScreen: (screen: TerminalScreen) => void,
    ): Promise<Result<AgentTerminal>> =>
      ask(workspace, id, (host, name) => runtime.openTerminal(host, name, size, onScreen)),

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
          const { machine, place, activity, isMissing } = viewConversation(workspace, id);
          const next = JSON.stringify([place, isMissing]);
          if (next !== current) {
            current = next;
            followed?.stop();
            followed = undefined;
            if (machine && place) {
              followed = runtime.follow(machine, place, (sighting) => tell(sighting, false));
            } else tell(undefined, isMissing);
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
        workspace.audit.record(action, subjectOf(agent));
      });
      publish(workspace.id, { type: 'agent_removed', agentId: agent.id });
      unwatchIfDone(workspace, agent.machineId);
    },

    close(): void {
      for (const { stop } of watched.values()) stop();
      watched.clear();
      outside.close();
    },
  };
  return agents;
}

export type Agents = ReturnType<typeof createAgents>;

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

function notOffered(tool: AgentTool) {
  return refused('invalid', `${agentTools[tool].name} has no such way to work.`);
}

function cannotCommit(tool: AgentTool) {
  return refused(
    'invalid',
    `When ${agentTools[tool].name} decides by itself, it can’t commit, and the merge has to be committed. Choose another mode.`,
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

export function refusedByRuntime(problem: AgentProblem, machine: StoredMachine) {
  return refused(
    unavailable.has(problem.kind) ? 'unavailable' : 'conflict',
    agentProblemText(problem, machine),
  );
}

export function refusedByGit(problem: GitProblem, machine: StoredMachine) {
  if (problem.kind === 'machine') return refusedByRuntime(problem, machine);
  return refused('unavailable', `Git on ${machine.device} said: ${problem.message}`);
}
