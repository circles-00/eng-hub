import {
  type Connection,
  listConnectionsRoute,
  listRedmineLinksRoute,
  type RedmineTicketLink,
} from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { hubQuery } from '../hub/queries';

export function useRedmineConnections(workspaceId: string): {
  connections: Connection[];
  primary: Connection | undefined;
  isLoading: boolean;
} {
  const query = useQuery(hubQuery(listConnectionsRoute, { params: { workspaceId } }));
  const connections = (query.data?.connections ?? []).filter((c) => c.service === 'redmine');
  return {
    connections,
    primary: connections[0],
    isLoading: query.isLoading,
  };
}

export function useRedmineLinks(workspaceId: string) {
  const query = useQuery(hubQuery(listRedmineLinksRoute, { params: { workspaceId } }));
  const byKey = new Map<string, RedmineTicketLink>();
  for (const link of query.data?.links ?? []) {
    byKey.set(link.ticketKey.toUpperCase(), link);
  }
  return { query, links: query.data?.links ?? [], byKey };
}
