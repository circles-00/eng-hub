import { type ChangeListName, type ChangeLists, listChangesRoute } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { hubQuery, slowMs } from '../hub/queries';

/**
 * Shows cached changes by default without polling GitHub/GitLab. Only fetches live on first load
 * when nothing has been cached yet; after that the user refreshes on demand with the Refresh button.
 */
export function useChangeLists(workspaceId: string, list: ChangeListName, enabled = true) {
  const params = { workspaceId };
  const saved = useQuery({
    ...hubQuery(listChangesRoute, { params, query: { list, saved: 'yes' } }),
    enabled,
    staleTime: 'static',
    refetchOnWindowFocus: false,
  });
  const wasRead = saved.data?.sources.some(({ updatedAt }) => updatedAt) ? saved.data : undefined;
  const needsInitialRead = enabled && saved.isSuccess && !wasRead;
  const live = useQuery({
    ...hubQuery(listChangesRoute, { params, query: { list } }, slowMs),
    enabled: needsInitialRead,
    staleTime: 'static',
    refetchOnWindowFocus: false,
  });
  return needsInitialRead ? live : saved;
}

export type ChangeGroup = ChangeLists['groups'][number];

export const allChanges = (groups: readonly ChangeGroup[]) =>
  groups.flatMap(({ changes }) => changes);
