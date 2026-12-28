import type {
  Agent,
  AgentEvent,
  AgentPermissions,
  AgentQuestion,
  AgentSource,
} from '@eng/contracts';
import { type LibraryServices, syncLibrary } from '../library/sync';
import { describeMachine, placeOnMachine } from '../machines/machines';
import { noSuchMachine } from '../machines/problems';
import { newId } from '../new-id';
import type {
  AgentHost,
  AgentProblem,
  AgentResult,
  AgentRuntime,
  AgentSighting,
  AgentTerminal,
  SeenAgent,
  TerminalScreen,
  TerminalSize,
} from '../ports/agent-runtime';
import type { StoredAgent, StoredMachine } from '../ports/records';
import type { GitProblem } from '../ports/working-copies';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { noSuchProject } from '../reviews/projects';
import { agentProblemText, describeAgent, findAgent, noSuchAgent } from './describe-agent';
import { findFindings } from './propose-agent';

export interface AgentServices extends LibraryServices {
  runtime: AgentRuntime;
  /** Tells the open pages of a workspace, and whoever passes news on to the user elsewhere. */
  publish: (workspaceId: string, event: AgentEvent) => void;
  onError: (error: unknown) => void;
}

export interface WantedAgent {
  source: AgentSource;
  projectId: string;
  machineId: string;
  worktree: boolean;
  permissions: AgentPermissions;
  prompt: string;
}

interface Watched {
  workspace: WorkspaceContext;
  last: AgentSighting | undefined;
  stop: () => void;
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

  const now = () => clock.now().toISOString();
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
    return after;
  }

  function hostOn(workspace: WorkspaceContext, machine: StoredMachine): AgentHost {
    const { folder, session } = placeOnMachine(workspace, machine);
    return { machine, folder, session };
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
      if (starting.has(agent.id)) continue;
      seeAgent(workspace, agent, sighting.agents.get(agent.id), !wasReachable);
    }
    unwatchIfDone(workspace, machineId);
  }

  function seeAgent(
    workspace: WorkspaceContext,
    agent: StoredAgent,
    seen: SeenAgent | undefined,
    wasOffline = false,
  ): void {
    const { id, seen: before } = agent;
    if (!seen) {
      if (agent.phase === 'running') {
        change(workspace, id, { phase: 'stopped', seen: null, unread: false });
      }
      return;
    }
    const isRunning = agent.phase === 'running';
    const isSame = isRunning && before && Bun.deepEquals(before, seen);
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
    change(workspace, id, { ...recovered, seen, unread }, isElsewhere ? news : null);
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
      agent = step(agent.worktree ? 'Making its worktree' : 'Looking at the folder');
      if (!agent) return stopped;
      const { checkout, worktree } = agent;
      if (worktree) {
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

    agent = step('Starting Claude');
    if (!agent?.work) return stopped;
    const host = hostOn(workspace, machine);
    const started = await runtime.start(host, {
      agentId: id,
      conversation: agent.conversation,
      prompt: agent.prompt,
      permissions: agent.permissions,
      folder: agent.work.folder,
      library: `${host.folder}/library`,
      claudeFolder: placeOnMachine(workspace, machine).claudeFolder,
    });
    if (!started.ok) return refusedByRuntime(started.problem, machine);
    if (!step('Starting Claude')) {
      await runtime.stop(host, id);
      return stopped;
    }
    change(workspace, id, { phase: 'running', step: null, seen: null });
    return done(undefined);
  }

  function launch(
    workspace: WorkspaceContext,
    machine: StoredMachine,
    id: string,
    action: 'agent_started' | 'agent_continued',
  ): void {
    const work = (async () => {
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
    })();
    starting.set(id, work);
    work.catch(onError);
  }

  /** An agent that is there, on a machine that still is too. */
  function reach(workspace: WorkspaceContext, id: string) {
    const agent = findAgent(workspace, id);
    if (!agent.ok) return agent;
    const machine = workspace.machines.find(agent.value.machineId);
    if (!machine) return noSuchMachine();
    return done({ agent: agent.value, machine, host: hostOn(workspace, machine) });
  }

  /** Does something with an agent that runs. */
  async function ask<Value>(
    workspace: WorkspaceContext,
    id: string,
    work: (host: AgentHost) => Promise<AgentResult<Value>>,
  ): Promise<Result<Value>> {
    const reached = reach(workspace, id);
    if (!reached.ok) return reached;
    const { agent, host, machine } = reached.value;
    if (agent.phase !== 'running') return refusedByRuntime({ kind: 'not_running' }, machine);
    const result = await work(host);
    return result.ok ? done(result.value) : refusedByRuntime(result.problem, machine);
  }

  const agents = {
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

    list: (workspace: WorkspaceContext): Agent[] =>
      workspace.agents.list().map((agent) => describe(workspace, agent)),

    read(workspace: WorkspaceContext, id: string): Result<Agent> {
      const agent = findAgent(workspace, id);
      return agent.ok ? done(describe(workspace, agent.value)) : agent;
    },

    start(workspace: WorkspaceContext, wanted: WantedAgent): Result<Agent> {
      const { source, machineId, permissions, prompt } = wanted;
      const project = workspace.projects.find(wanted.projectId);
      if (!project) return noSuchProject();
      const machine = workspace.machines.find(machineId);
      if (!machine) return noSuchMachine();
      const checkout = project.checkouts[machineId];
      if (!checkout) {
        return refused(
          'conflict',
          `The hub does not know where ${project.repository} is on ${machine.device}. Set its folder under Projects.`,
        );
      }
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
      const id = newId();
      const title = titleOf(prompt);
      const name = `${slugOf(title)}-${id.slice(0, 6)}`;
      const place = `${workspace.id}/worktrees/${name}`;
      const isApart = wanted.worktree || source.kind === 'findings';
      const at = now();
      const agent: StoredAgent = {
        id,
        title,
        prompt,
        permissions,
        source,
        machineId,
        device: machine.device,
        repository: project.repository,
        checkout,
        worktree: isApart ? { branch: `agent/${name}`, place, from } : null,
        work: null,
        conversation: crypto.randomUUID(),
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
      const reached = reach(workspace, id);
      if (!reached.ok) return reached;
      const { agent, machine } = reached.value;
      if (agent.phase !== 'stopped' || starting.has(id)) {
        return refused('conflict', 'This agent is running already.');
      }
      change(workspace, id, { phase: 'starting', problem: null, seen: null, unread: false });
      launch(workspace, machine, id, 'agent_continued');
      return agents.read(workspace, id);
    },

    async stop(workspace: WorkspaceContext, id: string): Promise<Result<Agent>> {
      const reached = reach(workspace, id);
      if (!reached.ok) return reached;
      const { agent, host, machine } = reached.value;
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
      const sent = await ask(workspace, id, (host) => runtime.prompt(host, id, text));
      if (!sent.ok) return sent;
      const agent = workspace.agents.find(id);
      if (agent) workspace.audit.record('agent_prompted', `${subjectOf(agent)}: ${titleOf(text)}`);
      return done({ done: true as const });
    },

    question: (workspace: WorkspaceContext, id: string): Promise<Result<AgentQuestion | null>> =>
      ask(workspace, id, (host) => runtime.question(host, id)),

    async answer(
      workspace: WorkspaceContext,
      id: string,
      answer: { questionId: string; key: string },
    ) {
      const pressed = await ask(workspace, id, (host) => runtime.answer(host, id, answer));
      if (!pressed.ok) return pressed;
      const agent = workspace.agents.find(id);
      if (agent) workspace.audit.record('agent_answered', `${subjectOf(agent)}: ${pressed.value}`);
      return done({ done: true as const });
    },

    openTerminal: (
      workspace: WorkspaceContext,
      id: string,
      size: TerminalSize,
      onScreen: (screen: TerminalScreen) => void,
    ): Promise<Result<AgentTerminal>> =>
      ask(workspace, id, (host) => runtime.openTerminal(host, id, size, onScreen)),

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

const unavailable = new Set<AgentProblem['kind']>([
  'machine',
  'no_runner',
  'no_claude',
  'ended_at_once',
]);

function refusedByRuntime(problem: AgentProblem, machine: StoredMachine) {
  return refused(
    unavailable.has(problem.kind) ? 'unavailable' : 'conflict',
    agentProblemText(problem, machine),
  );
}

export function refusedByGit(problem: GitProblem, machine: StoredMachine) {
  if (problem.kind === 'machine') return refusedByRuntime(problem, machine);
  return refused('unavailable', `Git on ${machine.device} said: ${problem.message}`);
}
