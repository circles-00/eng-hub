import {
  type closeTerminalsRoute,
  type MachineTerminals,
  mostTerminals,
  type RouteBody,
  type RouteResponse,
  type TerminalChange,
} from '@eng/contracts';
import { placeOnMachine } from '../machines/machines';
import { noSuchMachine } from '../machines/problems';
import { newId } from '../new-id';
import { plainLine } from '../plain-text';
import type {
  AgentHost,
  AgentRuntime,
  AgentTerminal,
  SeenTerminal,
  TerminalScreen,
  TerminalSize,
} from '../ports/agent-runtime';
import type { StoredMachine } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { refusedByRuntime } from './agents';
import { arrange, place, rearrange, terminalsOf } from './arrangement';

type Closing = RouteBody<typeof closeTerminalsRoute>;
type Closed = RouteResponse<typeof closeTerminalsRoute>;
type Arranged = MachineTerminals['spaces'];

/** Another page may keep its change first, and then this one is made on top of that. */
const mostTries = 5;

/** The terminals that the hub started for a workspace on a machine, and how they are arranged. */
export function createTerminals({ runtime }: { runtime: AgentRuntime }) {
  /** Shells that are being opened, so that asking several times at once opens one. */
  const opening = new Map<string, Promise<Result<void>>>();

  function reach(workspace: WorkspaceContext, machineId: string) {
    const machine = workspace.machines.find(machineId);
    if (!machine) return noSuchMachine();
    const { session } = placeOnMachine(workspace, machine);
    return done({ machine, host: { machine, session } satisfies AgentHost });
  }

  async function look(host: AgentHost, machine: StoredMachine) {
    const read = await runtime.terminals(host);
    if (!read.ok) return refusedByRuntime(read.problem, machine);
    const { terminals, arrangement, version } = read.value;
    const ids = terminals.map(({ id }) => id);
    return done({ terminals, version, arrangement: arrange(arrangement, ids) });
  }

  async function read(
    workspace: WorkspaceContext,
    machineId: string,
  ): Promise<Result<MachineTerminals>> {
    const reached = reach(workspace, machineId);
    if (!reached.ok) return reached;
    const { host, machine } = reached.value;
    const looked = await look(host, machine);
    if (!looked.ok) return looked;
    return done(describe(workspace, looked.value.arrangement.spaces, looked.value.terminals));
  }

  function describe(
    workspace: WorkspaceContext,
    spaces: Arranged,
    terminals: readonly SeenTerminal[],
  ): MachineTerminals {
    return {
      spaces,
      terminals: terminals.map(({ id, kind, folder, running }) => ({
        ...{ id, kind, running },
        title: plainLine((kind === 'agent' && workspace.agents.find(id)?.title) || folder),
      })),
    };
  }

  /** Opens a shell first, which then has a space of its own should the rest go wrong. */
  async function open(
    workspace: WorkspaceContext,
    { host, machine }: { host: AgentHost; machine: StoredMachine },
    { id, from }: Extract<TerminalChange, { do: 'open' }>,
  ): Promise<Result<void>> {
    const read = await runtime.terminals(host);
    if (!read.ok) return refusedByRuntime(read.problem, machine);
    const { terminals } = read.value;
    if (terminals.some((each) => each.id === id)) return done(undefined);
    if (terminals.length >= mostTerminals) {
      return refused('conflict', `${mostTerminals} terminals are open there. Close one first.`);
    }
    const beside = terminals.find((each) => each.id === from);
    if (from !== null && !beside) return isGone();
    const opened = await runtime.openShell(host, id, beside?.folder ?? null);
    if (!opened.ok) return refusedByRuntime(opened.problem, machine);
    workspace.audit.record('shell_opened', `${beside?.folder ?? '~'} on ${machine.device}`);
    return done(undefined);
  }

  return {
    read,

    async change(
      workspace: WorkspaceContext,
      machineId: string,
      change: TerminalChange,
    ): Promise<Result<MachineTerminals>> {
      const reached = reach(workspace, machineId);
      if (!reached.ok) return reached;
      const { host, machine } = reached.value;
      if (change.do === 'open') {
        if (change.from === null && change.place !== 'space') {
          return refused('invalid', 'This needs a terminal that it opens beside.');
        }
        const key = `${workspace.id}/${machineId}/${change.id}`;
        const opens = opening.get(key) ?? open(workspace, reached.value, change);
        opening.set(key, opens);
        const opened = await opens.finally(() => opening.delete(key));
        if (!opened.ok) return opened;
      }
      const made = newId();
      for (let tries = 0; tries < mostTries; tries += 1) {
        const looked = await look(host, machine);
        if (!looked.ok) return looked;
        const { arrangement, terminals, version } = looked.value;
        const after =
          change.do === 'open'
            ? place(arrangement, change.id, change)
            : rearrange(arrangement, change, made);
        if (!after) return isGone();
        const kept = await runtime.arrange(host, after, version);
        if (!kept.ok) return refusedByRuntime(kept.problem, machine);
        if (kept.value) return done(describe(workspace, after.spaces, terminals));
      }
      return refused('conflict', 'Others are changing these terminals too. Try again.');
    },

    /** Closes shells. An agent is ended by its own way, which says what that means. */
    async close(
      workspace: WorkspaceContext,
      machineId: string,
      { what, id, accepted }: Closing,
    ): Promise<Result<Closed>> {
      const reached = reach(workspace, machineId);
      if (!reached.ok) return reached;
      const { host, machine } = reached.value;
      const looked = await look(host, machine);
      if (!looked.ok) return looked;
      const ids = terminalsOf(looked.value.arrangement, { what, id });
      const agent = looked.value.terminals.find(
        (each) => each.kind === 'agent' && ids.includes(each.id),
      );
      if (agent) {
        const title = workspace.agents.find(agent.id)?.title ?? 'An agent';
        const where = what === 'space' ? 'in this space' : 'here';
        return refused('conflict', `“${title}” runs ${where}. Stop it or move it first.`);
      }
      const asked = await runtime.runningIn(host, ids);
      if (!asked.ok) return refusedByRuntime(asked.problem, machine);
      const running = [...asked.value].map(([id, programs]) => ({ id, programs }));
      const isKnown = ({ id, programs }: (typeof running)[number]) => {
        const known = accepted.find((each) => each.id === id)?.programs ?? [];
        return programs.every((program) => known.includes(program));
      };
      if (!running.every(isKnown)) return done({ closed: false, running });
      const shells = looked.value.terminals.filter((each) => ids.includes(each.id));
      for (const { id: shell, folder } of shells) {
        const closed = await runtime.closeShell(host, shell);
        if (!closed.ok) return refusedByRuntime(closed.problem, machine);
        workspace.audit.record('shell_closed', `${folder} on ${machine.device}`);
      }
      const now = await read(workspace, machineId);
      return now.ok ? done({ closed: true, now: now.value }) : now;
    },

    /** Undefined once it is closed. */
    async openShell(
      workspace: WorkspaceContext,
      machineId: string,
      id: string,
      size: TerminalSize,
      onScreen: (screen: TerminalScreen) => void,
    ): Promise<Result<AgentTerminal | undefined>> {
      const reached = reach(workspace, machineId);
      if (!reached.ok) return reached;
      const { host, machine } = reached.value;
      const read = await runtime.terminals(host);
      if (!read.ok) return refusedByRuntime(read.problem, machine);
      const isThere = read.value.terminals.some((each) => each.id === id && each.kind === 'shell');
      if (!isThere) return done(undefined);
      const opened = await runtime.openTerminal(host, id, size, onScreen);
      if (opened.ok) return done(opened.value);
      return opened.problem.kind === 'not_running'
        ? done(undefined)
        : refusedByRuntime(opened.problem, machine);
    },
  };
}

export type Terminals = ReturnType<typeof createTerminals>;

const isGone = () => refused('not_found', 'It is no longer there. Somebody may have closed it.');
