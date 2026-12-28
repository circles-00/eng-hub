import { listDevicesRoute } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { hubQuery } from '../hub/queries';

const lookEveryMs = 60_000;

/**
 * The devices that the hub knows of at once, and what is on the local network after it looked
 * there. It looks while `isLooking`, or once after `lookAgain`.
 */
export function useDevices(workspaceId: string, isLooking: boolean) {
  const params = { workspaceId };
  const known = useQuery(hubQuery(listDevicesRoute, { params, query: { search: 'no' } }));
  const looked = useQuery({
    ...hubQuery(listDevicesRoute, { params, query: { search: 'yes' } }),
    enabled: isLooking,
    refetchInterval: isLooking && lookEveryMs,
    // Saving a machine must not wait for the whole network.
    meta: { isBackground: true },
  });
  const newest = looked.dataUpdatedAt > known.dataUpdatedAt ? looked : known;
  return {
    query: looked.error ? { ...looked, data: newest.data } : newest,
    error: looked.error,
    isLooking: looked.isFetching,
    lookAgain: () => void looked.refetch(),
  };
}
