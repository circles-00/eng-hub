import { type ChangeListName, type ChangeLists, listChangesRoute } from '@eng/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { callHub } from '../hub/call-hub';
import { hubQuery, slowMs } from '../hub/queries';

/** What the hub has saved. Reading it never asks GitHub or GitLab, so it can be read at any time. */
export const savedLists = (workspaceId: string, list: ChangeListName) =>
  hubQuery(listChangesRoute, { params: { workspaceId }, query: { list, saved: 'yes' } });

/**
 * Asks GitHub and GitLab only for what was never read, like a new connection or project. After that
 * the user asks for news with the Refresh button.
 */
export function useChangeLists(workspaceId: string, list: ChangeListName) {
  const queryClient = useQueryClient();
  const options = savedLists(workspaceId, list);
  const saved = useQuery(options);
  const sources = saved.data?.sources ?? [];
  const isUnread = sources.some(({ updatedAt, problem }) => !updatedAt && !problem);
  const first = useQuery({
    ...hubQuery(listChangesRoute, { params: { workspaceId }, query: { list } }),
    queryFn: async ({ signal }) => {
      const input = { params: { workspaceId }, query: { list } };
      const lists = await callHub(listChangesRoute, input, signal, slowMs);
      queryClient.setQueryData(options.queryKey, lists);
      return lists;
    },
    enabled: isUnread,
    refetchOnWindowFocus: false,
    placeholderData: () => (saved.data?.groups.length ? saved.data : undefined),
  });
  return isUnread ? first : saved;
}

export type ChangeGroup = ChangeLists['groups'][number];

export const allChanges = (groups: readonly ChangeGroup[]) =>
  groups.flatMap(({ changes }) => changes);
