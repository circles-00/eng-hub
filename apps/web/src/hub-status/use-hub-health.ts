import { healthRoute } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { callHub } from '../call-hub';

export const checkIntervalMs = 5_000;

/** A hub that does not answer is a result here, not a query error. */
export function useHubHealth() {
  return useQuery({
    queryKey: ['hub-health'],
    queryFn: ({ signal }) => callHub(healthRoute, signal),
    refetchInterval: checkIntervalMs,
  });
}
