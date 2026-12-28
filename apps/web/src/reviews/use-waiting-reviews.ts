import type { Workspace } from '@eng/contracts';
import { useChangeLists } from './change-lists';

/** How many changes wait for the user's review. */
export function useWaitingReviews({ id, damaged }: Workspace): number {
  return useChangeLists(id, 'to_review', !damaged).data?.counts.needsYou ?? 0;
}
