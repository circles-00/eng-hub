import { type TerminalInput, type TerminalOutput, terminalInputSchema } from '@eng/contracts';
import type {
  Agents,
  AgentTerminal,
  TerminalScreen,
  TerminalSize,
  Terminals,
  WorkspaceContext,
} from '@eng/core';
import type { SocketConnection, SocketUse } from '../live/live-sockets';

/** A page further behind than this gets a whole screen once it has caught up. */
const mostWaiting = 256 * 1024;
const tryAgainMs = 1_000;

interface Viewer {
  connection: SocketConnection;
  size: TerminalSize | undefined;
  /** It needs a whole screen before changes make sense to it. */
  isBehind: boolean;
  stopLooking: () => void;
}

interface Shown {
  /** Nothing else has it. */
  key: string;
  /** What it says while there is no terminal, or the terminal. */
  open(size: TerminalSize, draw: (screen: TerminalScreen) => void): Promise<OpenedOr>;
  /** Called for each page that shows it. Returns how to stop looking. */
  look(): () => void;
}

type OpenedOr = AgentTerminal | 'waiting' | 'ended';

/** The terminals of agents and shells, each shared by all pages that show it. */
export function createShownTerminals(onError: (error: unknown) => void) {
  const shared = new Map<string, ReturnType<typeof share>>();

  function share({ key, open, look }: Shown) {
    const viewers = new Set<Viewer>();
    let terminal: AgentTerminal | undefined;
    let size: TerminalSize | undefined;
    let last: TerminalOutput['type'] | undefined;
    let isKeeping = false;

    function tell(message: TerminalOutput) {
      last = message.type;
      const text = JSON.stringify(message);
      for (const viewer of viewers) viewer.connection.send(text);
    }

    function draw(screen: TerminalScreen) {
      last = 'screen';
      const text = JSON.stringify({ type: 'screen', ...screen } satisfies TerminalOutput);
      for (const viewer of viewers) {
        if (viewer.isBehind && !screen.full) continue;
        viewer.isBehind = viewer.connection.waiting() > mostWaiting;
        if (!viewer.isBehind) viewer.connection.send(text);
      }
    }

    function resize(wanted: TerminalSize) {
      size = wanted;
      terminal?.resize(wanted);
    }

    /** Opens the terminal, and again whenever it is lost, for as long as someone looks. */
    async function keepOpen() {
      if (isKeeping) return;
      isKeeping = true;
      while (viewers.size > 0 && size) {
        const opened = await open(size, draw);
        if (typeof opened !== 'string') {
          terminal = opened;
          // The size may have changed while it was being opened.
          if (viewers.size > 0) terminal.resize(size);
          else terminal.close();
          await terminal.closed;
          terminal = undefined;
          continue;
        }
        if (last !== opened) tell({ type: opened });
        await Bun.sleep(tryAgainMs);
      }
      isKeeping = false;
    }

    function receive(viewer: Viewer, input: TerminalInput) {
      if (input.type === 'size') {
        viewer.size = { columns: input.columns, rows: input.rows };
        if (last && last !== 'screen') viewer.connection.send(JSON.stringify({ type: last }));
        resize(viewer.size);
        keepOpen().catch(onError);
        return;
      }
      // Whoever types sees it at their own size.
      if (viewer.size && !Bun.deepEquals(viewer.size, size)) resize(viewer.size);
      if (input.type === 'keys') terminal?.press(input.text);
      else terminal?.paste(input.text);
    }

    return {
      join(connection: SocketConnection): Viewer {
        const stopLooking = look();
        const viewer = { connection, size: undefined, isBehind: true, stopLooking };
        viewers.add(viewer);
        return viewer;
      },
      receive,
      caughtUp(viewer: Viewer) {
        if (viewer.isBehind && size) terminal?.resize(size);
      },
      leave(viewer: Viewer) {
        viewer.stopLooking();
        viewers.delete(viewer);
        const others = [...viewers].flatMap((other) => other.size ?? []);
        const [next] = others;
        if (viewers.size === 0) {
          terminal?.close();
          shared.delete(key);
        } else if (next && !others.some((other) => Bun.deepEquals(other, size))) resize(next);
      },
    };
  }

  /** What a socket does that a page opened for one of them. */
  return function use(shown: Shown): SocketUse {
    const { key } = shown;
    let screen: ReturnType<typeof share> | undefined;
    let viewer: Viewer | undefined;
    return {
      open(connection) {
        screen = shared.get(key) ?? share(shown);
        shared.set(key, screen);
        viewer = screen.join(connection);
      },
      message(text) {
        const input = terminalInputSchema.safeParse(parseJson(text));
        if (input.success && viewer) screen?.receive(viewer, input.data);
      },
      drained: () => viewer && screen?.caughtUp(viewer),
      close: () => viewer && screen?.leave(viewer),
    };
  };
}

export type ShowTerminal = ReturnType<typeof createShownTerminals>;

export function terminalOfAgent(
  agents: Agents,
  workspace: WorkspaceContext,
  agentId: string,
): Shown {
  return {
    key: `${workspace.id}/${agentId}`,
    look: () => agents.look(workspace, agentId),
    async open(size, draw) {
      const agent = agents.read(workspace, agentId);
      if (!agent.ok || agent.value.state === 'stopped') return 'ended';
      if (agent.value.state === 'starting') return 'waiting';
      const opened = await agents.openTerminal(workspace, agentId, size, draw);
      return opened.ok ? opened.value : 'waiting';
    },
  };
}

export function terminalOfShell(
  terminals: Terminals,
  workspace: WorkspaceContext,
  { machineId, shellId }: { machineId: string; shellId: string },
): Shown {
  return {
    key: `${workspace.id}/${machineId}/${shellId}`,
    look: () => () => {},
    async open(size, draw) {
      const opened = await terminals.openShell(workspace, machineId, shellId, size, draw);
      return opened.ok ? (opened.value ?? 'ended') : 'waiting';
    },
  };
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
