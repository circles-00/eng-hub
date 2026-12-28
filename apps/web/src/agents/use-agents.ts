import { listAgentsRoute } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { hubQuery } from '../hub/queries';

/** The hub tells about sessions that were started elsewhere only for a while after it was asked. */
const askEveryMs = 60_000;

/** All agents of a workspace. `useLive` keeps them up to date. */
export const useAgents = (workspaceId: string, isOn = true) =>
  useQuery({
    ...hubQuery(listAgentsRoute, { params: { workspaceId } }),
    enabled: isOn,
    refetchInterval: askEveryMs,
  });
