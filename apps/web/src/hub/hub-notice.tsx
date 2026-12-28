import { healthRoute } from '@eng/contracts';
import { Notice } from '@eng/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import styles from './hub-notice.module.css';
import { hubQuery } from './queries';

const whileFineMs = 15_000;
const whileLostMs = 2_000;

export const healthQuery = hubQuery(healthRoute, {});

/** Says when the hub can't be reached, and brings the page up to date when it is back. */
export function HubNotice() {
  const queryClient = useQueryClient();
  const { isError } = useQuery({
    ...healthQuery,
    refetchInterval: ({ state }) => (state.status === 'error' ? whileLostMs : whileFineMs),
  });
  const wasLost = useRef(false);

  useEffect(() => {
    if (wasLost.current && !isError) void queryClient.invalidateQueries();
    wasLost.current = isError;
  }, [isError, queryClient]);

  if (!isError) return null;
  return (
    <div className={styles.notice}>
      <Notice kind="error" title="Can't reach the hub">
        Trying again every few seconds. What you typed stays here. Check that the hub is running and
        that this device is on the same network.
      </Notice>
    </div>
  );
}
