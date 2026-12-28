import { type ChangeListName, type ChangeLists, listChangesRoute } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { hubQuery, slowMs } from '../hub/queries';

const refreshMs = 60_000;

/** Shows at once what the hub knew, and keeps asking for what is new. */
export function useChangeLists(workspaceId: string, list: ChangeListName, enabled = true) {
  const params = { workspaceId };
  const saved = useQuery({
    ...hubQuery(listChangesRoute, { params, query: { list, saved: 'yes' } }),
    enabled,
  });
  const wasRead = saved.data?.sources.some(({ updatedAt }) => updatedAt) ? saved.data : undefined;
  return useQuery({
    ...hubQuery(listChangesRoute, { params, query: { list } }, slowMs),
    enabled,
    refetchInterval: refreshMs,
    placeholderData: () => wasRead,
  });
}

export type ChangeGroup = ChangeLists['groups'][number];

export const allChanges = (groups: readonly ChangeGroup[]) =>
  groups.flatMap(({ changes }) => changes);
