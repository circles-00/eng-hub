import type { Workspace } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { savedLists } from './change-lists';

/** How many changes wait for the user's review, as far as the hub knows. */
export function useWaitingReviews({ id, damaged }: Workspace): number {
  const { data } = useQuery({ ...savedLists(id, 'to_review'), enabled: !damaged });
  return data?.counts.needsYou ?? 0;
}
