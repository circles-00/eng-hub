import {
  type Connection,
  type ListedTicket,
  listConnectionsRoute,
  listTicketsRoute,
  type RouteContract,
  readTicketRoute,
} from '@eng/contracts';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { callHub, type RouteInput } from '../hub/call-hub';
import { hubQuery } from '../hub/queries';

/** What Jira says. Changes made on the hub itself don't wait for it to be read again. */
function jiraQuery<Route extends RouteContract>(route: Route, input: RouteInput<Route>) {
  return { ...hubQuery(route, input), meta: { isBackground: true } };
}

export const ticketQuery = (workspaceId: string, jiraConnectionId: string, ticketKey: string) =>
  jiraQuery(readTicketRoute, { params: { workspaceId, jiraConnectionId, ticketKey } });

/** The Jira sites of a workspace. */
function useJiraSites(workspaceId: string) {
  const query = useQuery(hubQuery(listConnectionsRoute, { params: { workspaceId } }));
  return { query, sites: query.data?.connections.filter(isJira) ?? [] };
}

const isJira = ({ service }: Connection) => service === 'jira';

const ticketsInput = (workspaceId: string, jiraConnectionId: string) => ({
  params: { workspaceId, jiraConnectionId },
  query: {},
});

/** The user's open tickets, with each site loading and failing on its own. */
export function useJiraTickets(workspaceId: string) {
  const { query, sites } = useJiraSites(workspaceId);
  const answers = useQueries({
    queries: sites.map(({ id }) => ({
      ...jiraQuery(listTicketsRoute, ticketsInput(workspaceId, id)),
      // The order of a slow board is taken over once Jira has answered.
      refetchInterval: ({
        state,
      }: {
        state: { data?: { workflowsPending: boolean } | undefined };
      }) => (state.data?.workflowsPending ? 2_000 : false),
    })),
  });
  return { connections: query, ...sortAnswers(sites, answers) };
}

/** Reads the tickets of these sites again, and also how their projects work. */
export function useRefreshTickets(workspaceId: string) {
  const queryClient = useQueryClient();
  return (sites: readonly Connection[]) => {
    for (const { id } of sites) {
      const input = ticketsInput(workspaceId, id);
      void queryClient.prefetchQuery({
        ...jiraQuery(listTicketsRoute, input),
        queryFn: ({ signal }) =>
          callHub(listTicketsRoute, { ...input, query: { workflows: 'again' } }, signal),
      });
    }
  };
}

/** A ticket on the given site, or without one on every site that has its key. */
export function useTicket(workspaceId: string, ticketKey: string, connectionId?: string) {
  const { query, sites } = useJiraSites(workspaceId);
  const known = sites.filter(({ id }) => id === connectionId);
  const asked = known.length > 0 ? known : sites;
  const answers = useQueries({
    queries: asked.map(({ id }) => ticketQuery(workspaceId, id, ticketKey)),
  });
  return { connections: query, ...sortAnswers(asked, answers) };
}

interface Answer<Data> {
  data: Data | undefined;
  error: Error | null;
  isFetching: boolean;
  refetch: () => unknown;
}

function sortAnswers<Data>(sites: Connection[], answers: Answer<Data>[]) {
  const all = answers.flatMap((answer, index) => {
    const connection = sites[index];
    return connection ? [{ ...answer, connection, host: hostOf(connection) }] : [];
  });
  return {
    sites,
    loaded: all.flatMap(({ data, ...rest }) => (data === undefined ? [] : [{ ...rest, data }])),
    loading: all.filter(({ data, error }) => data === undefined && !error),
    failed: all.flatMap(({ data, error, ...rest }) =>
      data === undefined && error ? [{ ...rest, error }] : [],
    ),
  };
}

function hostOf({ address, label }: Connection): string {
  return address ? new URL(address).host : label;
}

const isInProgressStatus = (status: string) =>
  status
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ') === 'in progress';

/** For Today: what the user works on, and what comes after it. */
export function sortTickets({
  loaded,
}: {
  loaded: readonly { data: { tickets: readonly ListedTicket[] } }[];
}) {
  const tickets = loaded.flatMap(({ data }) => data.tickets);
  const toDo = tickets.filter(({ statusCategory }) => statusCategory === 'todo');
  return {
    inProgress: tickets.filter(
      ({ statusCategory, status }) =>
        statusCategory === 'in_progress' && isInProgressStatus(status),
    ),
    next: toDo.find(({ inCurrentSprint }) => inCurrentSprint) ?? toDo[0],
  };
}
