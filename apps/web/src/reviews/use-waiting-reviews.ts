import { listChangesRoute, type Workspace } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { hubQuery } from '../hub/queries';

/** How many changes wait for the user's review, read from the hub's cache without hitting forges. */
export function useWaitingReviews({ id, damaged }: Workspace): number {
  const { data } = useQuery({
    ...hubQuery(listChangesRoute, {
      params: { workspaceId: id },
      query: { list: 'to_review', saved: 'yes' },
    }),
    enabled: !damaged,
    staleTime: 'static',
    refetchOnWindowFocus: false,
  });
  return data?.counts.needsYou ?? 0;
}
