import {
  type ChangeLists,
  type LiveEvent,
  listChangesRoute,
  listMachinesRoute,
  liveEventSchema,
  livePath,
  type OpenChange,
  openChangeRoute,
} from '@eng/contracts';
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

function apply(queryClient: QueryClient, workspaceId: string, event: LiveEvent) {
  if (event.type === 'machines_online') {
    const { queryKey } = hubQuery(listMachinesRoute, { params: { workspaceId } });
    queryClient.setQueryData(
      queryKey,
      (known) =>
        known && {
          machines: known.machines.map((machine) => ({
            ...machine,
            online: event.online[machine.id] ?? machine.online,
          })),
        },
    );
    return;
  }

  if (event.type === 'ai_review') {
    const { changeId, review } = event;
    const summary = {
      state: review.state,
      findings: review.findingsAdded,
      verdict: review.verdict,
    };
    queryClient.setQueriesData<OpenChange>(
      { queryKey: [openChangeRoute.path, { params: { workspaceId, changeId } }] },
      (known) =>
        known && { ...known, aiReview: review, change: { ...known.change, aiReview: summary } },
    );
    queryClient.setQueriesData<ChangeLists>(
      { queryKey: [listChangesRoute.path, { params: { workspaceId } }] },
      (known) =>
        known && {
          ...known,
          groups: known.groups.map((group) => ({
            ...group,
            changes: group.changes.map((change) =>
              change.id === changeId ? { ...change, aiReview: summary } : change,
            ),
          })),
        },
    );
    if (review.state === 'finished') {
      void queryClient.invalidateQueries({
        queryKey: [openChangeRoute.path, { params: { workspaceId, changeId } }],
      });
    }
    return;
  }

  if (event.type === 'follow_up') {
    const { changeId, thread } = event;
    queryClient.setQueriesData<OpenChange>(
      { queryKey: [openChangeRoute.path, { params: { workspaceId, changeId } }] },
      (known) => {
        if (!known) return known;
        const exists = known.followUps.some((item) => item.id === thread.id);
        const followUps = exists
          ? known.followUps.map((item) => (item.id === thread.id ? thread : item))
          : [...known.followUps, thread];
        return { ...known, followUps };
      },
    );
  }
}
