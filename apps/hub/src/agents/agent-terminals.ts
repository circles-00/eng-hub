import { type TerminalInput, type TerminalOutput, terminalInputSchema } from '@eng/contracts';
import type {
  Agents,
  AgentTerminal,
  TerminalScreen,
  TerminalSize,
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

/** Each agent's one terminal, shared by all pages that show it. */
export function createAgentTerminals(agents: Agents, onError: (error: unknown) => void) {
  const shared = new Map<string, ReturnType<typeof share>>();

  function share(workspace: WorkspaceContext, agentId: string, key: string) {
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
        const agent = agents.read(workspace, agentId);
        const isOver = !agent.ok || agent.value.state === 'stopped';
        const opened =
          isOver || agent.value.state === 'starting'
            ? undefined
            : await agents.openTerminal(workspace, agentId, size, draw);
        if (opened?.ok) {
          terminal = opened.value;
          // The size may have changed while it was being opened.
          if (viewers.size > 0) terminal.resize(size);
          else terminal.close();
          await terminal.closed;
          terminal = undefined;
          continue;
        }
        const state = isOver ? 'ended' : 'waiting';
        if (last !== state) tell({ type: state });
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
      if (input.type === 'scroll') return terminal?.scroll(input.lines);
      // Whoever types sees it at their own size.
      if (viewer.size && !Bun.deepEquals(viewer.size, size)) resize(viewer.size);
      if (input.type === 'keys') terminal?.press(input.text);
      else terminal?.paste(input.text);
    }

    return {
      join(connection: SocketConnection): Viewer {
        const stopLooking = agents.look(workspace, agentId);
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

  /** What a socket does that a page opened for an agent of this workspace. */
  function use(workspace: WorkspaceContext, agentId: string): SocketUse {
    const key = `${workspace.id}/${agentId}`;
    let screen: ReturnType<typeof share> | undefined;
    let viewer: Viewer | undefined;
    return {
      open(connection) {
        screen = shared.get(key) ?? share(workspace, agentId, key);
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
  }

  return { use };
}

export type AgentTerminals = ReturnType<typeof createAgentTerminals>;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
