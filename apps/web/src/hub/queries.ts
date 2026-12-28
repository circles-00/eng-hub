import type { RouteContract, RouteResponse } from '@eng/contracts';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { callHub, type HubError, type RouteInput } from './call-hub';

/** What the hub first has to ask GitHub or GitLab for, or send there. */
export const slowMs = 60_000;

/** For `useQuery`. */
export function hubQuery<Route extends RouteContract>(
  route: Route,
  input: RouteInput<Route>,
  timeoutMs?: number,
) {
  return queryOptions<RouteResponse<Route>, HubError>({
    queryKey: [route.path, input],
    queryFn: ({ signal }) => callHub(route, input, signal, timeoutMs),
  });
}

/** A change. Whatever is on the screen is read again before it counts as done. */
export function useHubMutation<Route extends RouteContract>(
  route: Route,
  onDone?: (answer: RouteResponse<Route>) => void,
  timeoutMs?: number,
) {
  const queryClient = useQueryClient();
  return useMutation<RouteResponse<Route>, HubError, RouteInput<Route>>({
    mutationFn: (input) => callHub(route, input, undefined, timeoutMs),
    onSuccess: async (answer) => {
      await queryClient.invalidateQueries();
      onDone?.(answer);
    },
  });
}

/** Asks for something once, when the user wants it. What is on the screen stays as it is. */
export function useHubRequest<Route extends RouteContract>(route: Route) {
  return useMutation<RouteResponse<Route>, HubError, RouteInput<Route>>({
    mutationFn: (input) => callHub(route, input),
  });
}
