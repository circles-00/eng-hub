import type { LiveEvent } from '@eng/contracts';
import type { Clock, SessionRepository } from '@eng/core';
import type { WebSocketHandler } from 'bun';

/** Text that is pasted into a terminal is the largest that browsers send. */
const largestMessage = 256 * 1024;
/** A browser this far behind reads nothing any more. It gets everything again when it returns. */
const largestBacklog = 1_000_000;
const recheckMs = 5_000;

export interface SocketConnection {
  send(message: string): void;
  /** How many bytes the browser has not read yet. */
  waiting(): number;
}

/** What a socket is for, when it is not for the events of a workspace. */
export interface SocketUse {
  open(connection: SocketConnection): void;
  /** Called only while the session is valid. */
  message(text: string): void;
  /** The browser has read everything. */
  drained(): void;
  close(): void;
}

/** What the hub knows about an open socket. It is set once, before the socket opens. */
export interface LiveSocket {
  /** Empty for one that is of no workspace. */
  workspaceId: string;
  /** Of the session that opened it. */
  tokenHash: string;
  use?: SocketUse;
}

type Socket = Bun.ServerWebSocket<LiveSocket>;

/** The open pages, by workspace. An event reaches only the pages of its own workspace. */
export function createLiveSockets({
  sessions,
  clock,
}: {
  sessions: SessionRepository;
  clock: Clock;
}) {
  const open = new Map<string, Set<Socket>>();
  const others = new Set<Socket>();
  const all = () => [...open.values(), others].flatMap((sockets) => [...sockets]);
  let onFirst: (workspaceId: string) => void = () => {};
  let latest = new Map<string, string>();

  // A session can end while its page is open, and no request would notice.
  const recheck = setInterval(() => {
    for (const socket of all()) isSignedIn(socket);
  }, recheckMs);

  function isSignedIn(socket: Socket): boolean {
    const session = sessions.findByTokenHash(socket.data.tokenHash);
    if (session && session.expiresAt > clock.now().toISOString()) return true;
    socket.close(4401, 'signed out');
    return false;
  }

  const handler: WebSocketHandler<LiveSocket> = {
    data: {} as LiveSocket,
    maxPayloadLength: largestMessage,
    backpressureLimit: largestBacklog,
    closeOnBackpressureLimit: true,
    open(socket) {
      const { workspaceId, use } = socket.data;
      if (use) {
        others.add(socket);
        use.open({
          send: (message) => void socket.send(message),
          waiting: () => socket.getBufferedAmount(),
        });
        return;
      }
      const sockets = open.get(workspaceId) ?? new Set();
      const isFirst = sockets.size === 0;
      sockets.add(socket);
      open.set(workspaceId, sockets);
      if (isFirst) latest.delete(workspaceId);
      const message = latest.get(workspaceId);
      if (message) socket.send(message);
      if (isFirst) onFirst(workspaceId);
    },
    message(socket, message) {
      const { use } = socket.data;
      if (use && typeof message === 'string' && isSignedIn(socket)) use.message(message);
    },
    drain: (socket) => socket.data.use?.drained(),
    close(socket) {
      const { workspaceId, use } = socket.data;
      if (use) {
        others.delete(socket);
        use.close();
        return;
      }
      const sockets = open.get(workspaceId);
      sockets?.delete(socket);
      if (sockets?.size === 0) open.delete(workspaceId);
    },
  };

  return {
    handler,
    isOpen: (workspaceId: string) => open.has(workspaceId),
    /** Called when the first page of a workspace opens. */
    whenFirstOpens(start: (workspaceId: string) => void) {
      onFirst = start;
    },
    /** Which machines are online is also told to pages that open later. They read the rest. */
    send(workspaceId: string, event: LiveEvent) {
      const message = JSON.stringify(event);
      if (event.type === 'machines_online') latest.set(workspaceId, message);
      for (const socket of [...(open.get(workspaceId) ?? [])]) {
        if (isSignedIn(socket)) socket.send(message);
      }
    },
    close() {
      clearInterval(recheck);
      latest = new Map();
      for (const socket of all()) socket.close(1001, 'the hub is stopping');
    },
  };
}

export type LiveSockets = ReturnType<typeof createLiveSockets>;
