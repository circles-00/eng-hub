import {
  type Connection,
  listConnectionsRoute,
  listTicketsRoute,
  type RouteContract,
  readTicketRoute,
} from '@eng/contracts';
import { useQueries, useQuery } from '@tanstack/react-query';
import type { RouteInput } from '../hub/call-hub';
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

/** The user's open tickets, with each site loading and failing on its own. */
export function useJiraTickets(workspaceId: string) {
  const { query, sites } = useJiraSites(workspaceId);
  const answers = useQueries({
    queries: sites.map(({ id }) =>
      jiraQuery(listTicketsRoute, { params: { workspaceId, jiraConnectionId: id } }),
    ),
  });
  return { connections: query, ...sortAnswers(sites, answers) };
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
