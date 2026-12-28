import { listAgentsRoute } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { hubQuery } from '../hub/queries';

/** All agents of a workspace. `useLive` keeps them up to date. */
export const useAgents = (workspaceId: string, isOn = true) =>
  useQuery({ ...hubQuery(listAgentsRoute, { params: { workspaceId } }), enabled: isOn });
