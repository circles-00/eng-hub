import type { LiveEvent } from '@eng/contracts';
import type { Clock, SessionRepository } from '@eng/core';
import type { WebSocketHandler } from 'bun';

/** Browsers send nothing yet. */
const largestMessage = 4_096;
/** A browser this far behind reads nothing any more. It gets everything again when it returns. */
const largestBacklog = 1_000_000;
const recheckMs = 5_000;

/** What the hub knows about an open socket. It is set once, before the socket opens. */
export interface LiveSocket {
  workspaceId: string;
  /** Of the session that opened it. */
  tokenHash: string;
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
  let onFirst: (workspaceId: string) => void = () => {};
  let latest = new Map<string, string>();

  // A session can end while its page is open, and no request would notice.
  const recheck = setInterval(() => {
    for (const sockets of open.values()) for (const socket of [...sockets]) isSignedIn(socket);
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
      const { workspaceId } = socket.data;
      const sockets = open.get(workspaceId) ?? new Set();
      const isFirst = sockets.size === 0;
      sockets.add(socket);
      open.set(workspaceId, sockets);
      if (isFirst) latest.delete(workspaceId);
      const message = latest.get(workspaceId);
      if (message) socket.send(message);
      if (isFirst) onFirst(workspaceId);
    },
    message() {},
    close(socket) {
      const { workspaceId } = socket.data;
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
      for (const sockets of open.values()) {
        for (const socket of [...sockets]) socket.close(1001, 'the hub is stopping');
      }
    },
  };
}

export type LiveSockets = ReturnType<typeof createLiveSockets>;
