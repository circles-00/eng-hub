import { type Agent, type AgentEvent, agentTools, type WaitingPrompt } from '@eng/contracts';
import { isSameAccount } from '../machines/machines';
import { noSuchMachine } from '../machines/problems';
import type {
  AgentActivity,
  AgentHost,
  AgentRuntime,
  AgentSighting,
  ConversationPlace,
  SeenAgent,
} from '../ports/agent-runtime';
import type { MachineAccess } from '../ports/machine-access';
import type { StoredMachine } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { agentProblemText, noSuchAgent, stateOf } from './describe-agent';

/** Every workspace but this one. Null when one of them can't be read. */
export type OtherWorkspaces = (workspaceId: string) => WorkspaceContext[] | null;

interface OutsideServices {
  runtime: AgentRuntime;
  otherWorkspaces: OtherWorkspaces;
  publish: (workspaceId: string, event: AgentEvent) => void;
  waitingFor: (workspace: WorkspaceContext, agentId: string) => WaitingPrompt[];
  /** Sends what was kept until it waits, or drops that when it is gone. */
  tend: (workspace: WorkspaceContext, agentId: string) => void;
  onError: (error: unknown) => void;
}

export interface ViewedConversation {
  machine?: MachineAccess;
  place: ConversationPlace | null;
  activity: AgentActivity | 'ended';
  /** It should have a conversation, and none was found. */
  isMissing: boolean;
  /** True when its machine does not answer, so the hub can't tell whether it has a conversation. */
  isAway?: boolean;
}

interface Watched {
  workspace: WorkspaceContext;
  last: AgentSighting | undefined;
  /** What the pages were told. */
  told: Map<string, Agent>;
  /** Settles once it was seen what runs there, or that takes long. */
  isKnown: Promise<void>;
  stop: () => void;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** How long changes are told after somebody asked. An open page asks more often than this. */
const watchForMs = 3 * 60_000;
/** How long a list waits for a machine that was not looked at yet. */
const firstLookMs = 1_500;

/** A terminal is only the same one when it began at the same moment. */
const idOf = (machineId: string, terminal: string, { startedAt }: SeenAgent) =>
  ['outside', machineId, terminal, Date.parse(startedAt).toString(36)].join('.');

export const isOutsideId = (id: string) => id.startsWith('outside.');

/** Sessions that were started on a machine without the hub. Nothing of them is kept. */
export function createOutsideAgents(services: OutsideServices) {
  const { runtime, otherWorkspaces, publish, waitingFor, tend, onError } = services;
  const watched = new Map<string, Watched>();
  const hostOn = (machine: MachineAccess): AgentHost => ({ machine, session: null });

  /** The project whose folder it works in. Undefined when it belongs to another workspace. */
  function findRepository(
    workspace: WorkspaceContext,
    machine: StoredMachine,
    folder: string,
  ): string | null | undefined {
    const [own] = checkoutsIn(workspace, machine, folder);
    const others = otherWorkspaces(workspace.id);
    // It may belong to one that can't be read.
    if (!others) return own?.repository;
    const isElsewhere = others.some((other) => {
      const [theirs] = other.machines
        .list()
        .filter((each) => isSameAccount(each, machine))
        .flatMap((each) => checkoutsIn(other, each, folder))
        .toSorted((a, b) => b.checkout.length - a.checkout.length);
      return (
        folder.includes(`/eng-system/${other.id}/`) ||
        (theirs && theirs.checkout.length > (own?.checkout.length ?? 0))
      );
    });
    return isElsewhere ? undefined : (own?.repository ?? null);
  }

  function describe(
    workspace: WorkspaceContext,
    machine: StoredMachine,
    terminal: string,
    seen: SeenAgent,
    told: Agent | undefined,
  ): Agent | undefined {
    const repository = findRepository(workspace, machine, seen.folder);
    if (repository === undefined) return undefined;
    const state = stateOf({ phase: 'running', seen, unread: false }, true);
    const id = idOf(machine.id, terminal, seen);
    return {
      id,
      title: seen.doing ?? agentTools[seen.tool].name,
      state,
      doing: null,
      problem: null,
      turn: seen.turn,
      machineId: machine.id,
      device: machine.device,
      tool: seen.tool,
      model: null,
      outside: true,
      repository,
      source: null,
      comments: null,
      permissions: null,
      folder: seen.folder,
      branch: null,
      conversation: seen.conversation?.id ?? null,
      waiting: waitingFor(workspace, id),
      startedAt: seen.startedAt,
      changedAt: told?.state === state ? told.changedAt : new Date().toISOString(),
    };
  }

  function agentsIn({ workspace, last, told }: Watched, machineId: string): Agent[] {
    const machine = workspace.machines.find(machineId);
    if (!machine) return [];
    if (last?.ok === false) {
      return [...told.values()].map((agent) => ({ ...agent, state: 'offline' }));
    }
    return [...(last?.agents ?? [])].flatMap(([terminal, seen]) => {
      const before = told.get(idOf(machineId, terminal, seen));
      return describe(workspace, machine, terminal, seen, before) ?? [];
    });
  }

  function see(entry: Watched, machineId: string, sighting: AgentSighting): void {
    const { workspace } = entry;
    const before = entry.told;
    entry.last = sighting;
    const now = new Map(agentsIn(entry, machineId).map((agent) => [agent.id, agent]));
    entry.told = now;
    for (const agent of now.values()) {
      if (!Bun.deepEquals(agent, before.get(agent.id))) {
        publish(workspace.id, { type: 'agent', agent, news: null });
        if (agent.state === 'idle') tend(workspace, agent.id);
      }
    }
    for (const id of before.keys()) {
      if (now.has(id)) continue;
      publish(workspace.id, { type: 'agent_removed', agentId: id });
      tend(workspace, id);
    }
  }

  function watch(workspace: WorkspaceContext, machine: StoredMachine): Watched {
    const key = `${workspace.id}/${machine.id}`;
    const entry = watched.get(key) ?? begin();
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      entry.stop();
      watched.delete(key);
    }, watchForMs);
    entry.timer.unref();
    return entry;

    function begin(): Watched {
      const known = Promise.withResolvers<void>();
      const created: Watched = {
        workspace,
        last: undefined,
        told: new Map(),
        isKnown: Promise.race([known.promise, Bun.sleep(firstLookMs)]),
        stop: () => {},
        timer: undefined,
      };
      watched.set(key, created);
      created.stop = runtime.watch(hostOn(machine), (sighting) => {
        try {
          see(created, machine.id, sighting);
          known.resolve();
        } catch (error) {
          onError(error);
        }
      }).stop;
      return created;
    }
  }

  /** A machine that was removed may refuse the hub, which then should not keep asking. */
  function stopRemoved(workspace: WorkspaceContext): void {
    for (const [key, entry] of watched) {
      const [workspaceId, machineId = ''] = key.split('/');
      if (workspaceId !== workspace.id || workspace.machines.find(machineId)) continue;
      clearTimeout(entry.timer);
      entry.stop();
      watched.delete(key);
    }
  }

  /** Looks at it again, because what is not kept may be another workspace's by now. */
  function find(workspace: WorkspaceContext, id: string) {
    const [, machineId = '', terminal = ''] = id.split('.');
    const machine = workspace.machines.find(machineId);
    if (!machine) return noSuchMachine();
    const entry = watch(workspace, machine);
    const agent = agentsIn(entry, machineId).find((each) => each.id === id);
    if (!agent) return noSuchAgent();
    const seen = entry.last?.ok ? entry.last.agents.get(terminal) : undefined;
    return done({ agent, machine, name: terminal, seen });
  }

  /** False while its machine was not looked at yet, or does not answer. */
  function isGone(workspace: WorkspaceContext, id: string): boolean {
    const [, machineId = ''] = id.split('.');
    const machine = workspace.machines.find(machineId);
    if (!machine) return true;
    const entry = watch(workspace, machine);
    return entry.last?.ok === true && !agentsIn(entry, machineId).some((each) => each.id === id);
  }

  const subjectOf = ({ title, device }: Agent) => `${title} on ${device}, started elsewhere`;

  return {
    isGone,

    /** Tells what is different about one, other than what is seen of it. */
    refresh(workspace: WorkspaceContext, id: string): void {
      const [, machineId = ''] = id.split('.');
      const entry = watched.get(`${workspace.id}/${machineId}`);
      if (entry?.last) see(entry, machineId, entry.last);
    },

    async list(workspace: WorkspaceContext): Promise<Agent[]> {
      const machines = workspace.machines.list();
      stopRemoved(workspace);
      await Promise.all(machines.map((machine) => watch(workspace, machine).isKnown));
      return machines.flatMap(({ id }) => {
        const entry = watched.get(`${workspace.id}/${id}`);
        return entry ? agentsIn(entry, id) : [];
      });
    },

    /** Where they work on a machine, whichever workspace they belong to. Nobody is shown this. */
    async foldersOn(workspace: WorkspaceContext, machine: StoredMachine): Promise<string[]> {
      const entry = watch(workspace, machine);
      await entry.isKnown;
      return entry.last?.ok ? [...entry.last.agents.values()].map(({ folder }) => folder) : [];
    },

    read(workspace: WorkspaceContext, id: string): Result<Agent> {
      const found = find(workspace, id);
      return found.ok ? done(found.value.agent) : found;
    },

    reach(workspace: WorkspaceContext, id: string) {
      const found = find(workspace, id);
      if (!found.ok) return found;
      const { machine, name } = found.value;
      return done({ machine, host: hostOn(machine), name, isRunning: true });
    },

    viewConversation(workspace: WorkspaceContext, id: string): ViewedConversation {
      const found = find(workspace, id);
      if (!found.ok) return { place: null, activity: 'ended', isMissing: true };
      const { machine, agent, seen } = found.value;
      if (!seen) {
        return {
          machine,
          place: null,
          activity: 'waiting',
          isMissing: false,
          isAway: agent.state === 'offline',
        };
      }
      const { conversation, activity, tool, turn } = seen;
      return {
        machine,
        place: conversation && { tool, folder: agent.folder ?? '', ...conversation },
        activity,
        isMissing: conversation === null && turn > 0,
      };
    },

    /** Ends what the user started. The hub can't continue it, but its tool can. */
    async stop(workspace: WorkspaceContext, id: string): Promise<Result<Agent>> {
      const found = find(workspace, id);
      if (!found.ok) return found;
      const { agent, machine, name } = found.value;
      const stopped = await runtime.stop(hostOn(machine), name);
      if (!stopped.ok) return refused('unavailable', agentProblemText(stopped.problem, machine));
      workspace.audit.record('agent_stopped', subjectOf(agent));
      return done({ ...agent, state: 'stopped' });
    },

    subjectOf(workspace: WorkspaceContext, id: string): string | undefined {
      const found = find(workspace, id);
      return found.ok ? subjectOf(found.value.agent) : undefined;
    },

    close(): void {
      for (const { stop, timer } of watched.values()) {
        clearTimeout(timer);
        stop();
      }
      watched.clear();
    },
  };
}

/** The projects whose checkout holds this folder, the closest first. */
const checkoutsIn = ({ projects }: WorkspaceContext, { id }: StoredMachine, folder: string) =>
  projects
    .list()
    .flatMap(({ repository, checkouts }) => {
      const checkout = checkouts[id];
      return checkout && `${folder}/`.startsWith(`${checkout.replace(/\/+$/, '')}/`)
        ? [{ repository, checkout }]
        : [];
    })
    .toSorted((a, b) => b.checkout.length - a.checkout.length);
