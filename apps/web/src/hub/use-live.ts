import { type LiveEvent, listMachinesRoute, liveEventSchema, livePath } from '@eng/contracts';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { hubQuery } from './queries';

const firstWaitMs = 1_000;
const longestWaitMs = 15_000;
/** The hub ends a socket with this when its session is over. */
const signedOut = 4401;

/** Keeps the page up to date with what happens in a workspace without it asking. */
export function useLive(workspaceId: string, isOn: boolean) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!isOn) return;
    let socket: WebSocket | undefined;
    let waitMs = firstWaitMs;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function connect() {
      const address = livePath.replace(':workspaceId', encodeURIComponent(workspaceId));
      socket = new WebSocket(address);
      socket.onmessage = ({ data }) => {
        waitMs = firstWaitMs;
        const event = liveEventSchema.safeParse(JSON.parse(data));
        if (event.success) apply(queryClient, workspaceId, event.data);
      };
      socket.onclose = ({ code }) => {
        // Any request shows that the session is over, and leads to signing in.
        if (code === signedOut) void queryClient.invalidateQueries();
        timer = setTimeout(connect, waitMs);
        waitMs = Math.min(waitMs * 2, longestWaitMs);
      };
    }

    /** A phone that was asleep must not wait for the timer. */
    function onVisible() {
      if (document.visibilityState !== 'visible' || socket?.readyState !== WebSocket.CLOSED) return;
      clearTimeout(timer);
      connect();
    }

    connect();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(timer);
      if (!socket) return;
      socket.onclose = null;
      socket.close();
    };
  }, [workspaceId, isOn, queryClient]);
}

function apply(queryClient: QueryClient, workspaceId: string, { online }: LiveEvent) {
  const { queryKey } = hubQuery(listMachinesRoute, { params: { workspaceId } });
  queryClient.setQueryData(
    queryKey,
    (known) =>
      known && {
        machines: known.machines.map((machine) => ({
          ...machine,
          online: online[machine.id] ?? machine.online,
        })),
      },
  );
}
