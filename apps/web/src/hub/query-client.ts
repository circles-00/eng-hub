import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { HubError } from './call-hub';
import { healthQuery } from './hub-notice';

/** `onSignedOut` runs when the hub no longer knows this browser's session. */
export function createQueryClient(onSignedOut: () => void): QueryClient {
  function onError(error: Error) {
    if (!(error instanceof HubError)) return;
    if (error.code === 'signed_out') {
      queryClient.clear();
      onSignedOut();
    }
    // So that the notice shows at once, and not at the next check.
    if (error.reason === 'unreachable' && queryClient.isFetching(healthQuery) === 0) {
      const health = queryClient.getQueryState(healthQuery.queryKey);
      if (health?.status !== 'error') void queryClient.refetchQueries(healthQuery);
    }
  }

  const queryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      // The hub can be reachable while the browser believes it is offline.
      queries: { networkMode: 'always', retry: false },
      mutations: { networkMode: 'always' },
    },
  });
  return queryClient;
}
