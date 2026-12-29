import { type OpenChange, openChangeRoute } from '@eng/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { callHub } from '../hub/call-hub';
import { hubQuery, slowMs } from '../hub/queries';

/** Live updates are quicker. This is for those that got lost while an AI review runs. */
const workingMs = 5_000;

/**
 * The change as the user sees it, cached by default so opening or switching tabs never hammers
 * GitHub/GitLab. Calling `refresh()` fetches the latest from the forge on demand; new commits wait
 * in `arrived` until the user asks to view them.
 */
export function useOpenChange(workspaceId: string, changeId: string) {
  const queryClient = useQueryClient();
  const params = { workspaceId, changeId };
  const [arrived, setArrived] = useState<OpenChange>();
  const [isRefreshing, setRefreshing] = useState(false);
  const options = hubQuery(openChangeRoute, { params, query: { saved: 'yes' } }, slowMs);
  const query = useQuery({ ...options, staleTime: 'static', refetchOnWindowFocus: false });
  const key = JSON.stringify(options.queryKey);

  const show = useCallback(
    (change: OpenChange | ((current: OpenChange) => OpenChange)) => {
      queryClient.setQueryData<OpenChange>(JSON.parse(key), (current) =>
        typeof change === 'function' ? current && change(current) : change,
      );
    },
    [queryClient, key],
  );

  const read = useCallback(
    async (query: { saved?: 'yes' }) => {
      const before = queryClient.getQueryData<OpenChange>(JSON.parse(key));
      const input = { params: { workspaceId, changeId }, query };
      const latest = await callHub(openChangeRoute, input, undefined, slowMs).catch(
        () => undefined,
      );
      const shown = queryClient.getQueryData<OpenChange>(JSON.parse(key));
      // An answer from before the user or the AI did something is not shown after it.
      if (!latest || !shown || shown !== before) return;
      if (latest.headCommit === shown.headCommit) show(latest);
      else setArrived(latest);
    },
    [queryClient, key, show, workspaceId, changeId],
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await read({});
    } finally {
      setRefreshing(false);
    }
  }, [read]);

  const isWorking =
    query.data?.aiReview?.state === 'running' ||
    query.data?.followUps.some(({ state }) => state === 'answering') === true;
  useEffect(() => {
    if (!isWorking) return;
    const timer = setInterval(() => void read({ saved: 'yes' }), workingMs);
    return () => clearInterval(timer);
  }, [isWorking, read]);

  return {
    query,
    /** The change with commits the user has not asked to see yet. */
    arrived,
    showArrived() {
      if (arrived) show(arrived);
      setArrived(undefined);
    },
    /** Changes what is shown at once, before the hub has answered. */
    edit: show,
    refresh,
    isRefreshing,
  };
}
