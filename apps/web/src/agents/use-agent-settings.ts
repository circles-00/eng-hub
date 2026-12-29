import { type Agent, readAgentSettingsRoute } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { hubQuery } from '../hub/queries';

/** It can be changed in the terminal, and nothing tells about that. */
const lookEveryMs = 30_000;

/** What an agent runs with. The hub knows that of its own, and reads it from the others. */
export function useAgentSettings(workspaceId: string, agent: Agent) {
  const { id: agentId, outside, state, turn, permissions, model } = agent;
  const { queryKey, ...reading } = hubQuery(readAgentSettingsRoute, {
    params: { workspaceId, agentId },
  });
  const query = useQuery({
    ...reading,
    queryKey: [...queryKey, turn],
    enabled: outside && state !== 'offline',
    refetchInterval: lookEveryMs,
    placeholderData: (before) => before,
  });
  return { query, settings: outside ? query.data : { permissions, model } };
}
