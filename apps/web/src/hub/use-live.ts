import {
  type AgentEvent,
  type ChangeLists,
  type LiveEvent,
  listAgentsRoute,
  listChangesRoute,
  listMachinesRoute,
  listUserQuestionsRoute,
  liveEventSchema,
  livePath,
  type OpenChange,
  openChangeRoute,
  readTicketRecordRoute,
  readTodayRoute,
} from '@eng/contracts';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { keepSocket } from './keep-socket';
import { mergeAiReview, mergeFollowUp } from './merge-live';
import { hubQuery } from './queries';

/** Keeps the page up to date with what happens in a workspace without it asking. */
export function useLive(workspaceId: string, isOn: boolean) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!isOn) return;
    let wasOpen = false;
    const address = livePath.replace(':workspaceId', encodeURIComponent(workspaceId));
    const { close } = keepSocket(() => address, {
      onOpen() {
        // Nobody tells what agents did while there was no connection.
        if (wasOpen) {
          refresh(queryClient, [
            listAgentsRoute.path,
            listUserQuestionsRoute.path,
            ...showingAgents,
          ]);
        }
        wasOpen = true;
      },
      onMessage(data) {
        const event = liveEventSchema.safeParse(data);
        if (event.success) apply(queryClient, workspaceId, event.data);
      },
      // Any request shows that the session is over, and leads to signing in.
      onSignedOut: () => void queryClient.invalidateQueries(),
    });
    return close;
  }, [workspaceId, isOn, queryClient]);
}

/** Today and a ticket show how their agents are too. */
const showingAgents = [readTodayRoute.path, readTicketRecordRoute.path];

function refresh(queryClient: QueryClient, paths: string[]) {
  for (const path of paths) void queryClient.invalidateQueries({ queryKey: [path] });
}

export function applyAgent(queryClient: QueryClient, workspaceId: string, event: AgentEvent) {
  const { queryKey } = hubQuery(listAgentsRoute, { params: { workspaceId } });
  const changed = event.type === 'agent' ? event.agent : undefined;
  const id = event.type === 'agent' ? event.agent.id : event.agentId;
  const before = queryClient.getQueryData(queryKey)?.agents.find((agent) => agent.id === id);
  queryClient.setQueryData(queryKey, (known) => {
    if (!known) return known;
    if (!changed) return { ...known, agents: known.agents.filter((agent) => agent.id !== id) };
    return {
      ...known,
      agents: known.agents.some((agent) => agent.id === id)
        ? known.agents.map((agent) => (agent.id === id ? changed : agent))
        : [...known.agents, changed],
    };
  });
  // An answer that is on its way may be older than this, and would undo it.
  if (queryClient.isFetching({ queryKey, exact: true }) > 0) {
    void queryClient
      .cancelQueries({ queryKey, exact: true }, { revert: false })
      .then(() => queryClient.invalidateQueries({ queryKey, exact: true }));
  }
  if (before?.state !== changed?.state) refresh(queryClient, showingAgents);
  // The hub still has what was not sent to it.
  if (!changed && before && before.waiting.length > 0) {
    refresh(queryClient, [listAgentsRoute.path]);
  }
}

function apply(queryClient: QueryClient, workspaceId: string, event: LiveEvent) {
  if (event.type === 'agent' || event.type === 'agent_removed') {
    applyAgent(queryClient, workspaceId, event);
    return;
  }

  if (event.type === 'user_questions') {
    const { queryKey } = hubQuery(listUserQuestionsRoute, { params: { workspaceId } });
    void queryClient.cancelQueries({ queryKey }).then(() => {
      queryClient.setQueryData(queryKey, { questions: event.questions });
    });
    refresh(queryClient, [readTodayRoute.path]);
    return;
  }

  if (event.type === 'remarks') {
    const { changeId, remarks } = event;
    queryClient.setQueriesData<OpenChange>(
      { queryKey: [openChangeRoute.path, { params: { workspaceId, changeId } }] },
      (known) => known && { ...known, remarks },
    );
    return;
  }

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
    const { changeId, review, remarks } = event;
    queryClient.setQueriesData<OpenChange>(
      { queryKey: [openChangeRoute.path, { params: { workspaceId, changeId } }] },
      (known) => {
        if (!known) return known;
        const merged = mergeAiReview(known.aiReview, review);
        return {
          ...known,
          aiReview: merged,
          ...(remarks !== undefined && merged.id === review.id ? { remarks } : {}),
          change: {
            ...known.change,
            aiReview: {
              state: merged.state,
              findings: merged.findingsAdded,
              verdict: merged.verdict,
            },
          },
        };
      },
    );
    const summary = {
      state: review.state,
      findings: review.findingsAdded,
      verdict: review.verdict,
    };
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
    return;
  }

  if (event.type === 'follow_up') {
    const { changeId, thread } = event;
    queryClient.setQueriesData<OpenChange>(
      { queryKey: [openChangeRoute.path, { params: { workspaceId, changeId } }] },
      (known) => {
        if (!known) return known;
        const existing = known.followUps.find((item) => item.id === thread.id);
        const merged = mergeFollowUp(existing, thread);
        const followUps = existing
          ? known.followUps.map((item) => (item.id === thread.id ? merged : item))
          : [...known.followUps, merged];
        return { ...known, followUps };
      },
    );
  }
}
