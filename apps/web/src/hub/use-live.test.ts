import { expect, test } from 'bun:test';
import { type Agent, listAgentsRoute } from '@eng/contracts';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { hubQuery } from './queries';
import { applyAgent } from './use-live';

const { queryKey } = hubQuery(listAgentsRoute, { params: { workspaceId: 'acme' } });
const agentThat = (state: Agent['state']) => ({ id: 'a1', state, waiting: [] }) as unknown as Agent;

for (const isFirst of [true, false]) {
  test(`an answer from before a live update does not undo it, ${isFirst ? 'at first' : 'later'}`, async () => {
    const queryClient = new QueryClient();
    if (!isFirst) queryClient.setQueryData(queryKey, { agents: [agentThat('idle')], unsent: [] });
    const answers: ((agent: Agent) => void)[] = [];
    const observer = new QueryObserver(queryClient, {
      queryKey,
      queryFn: () =>
        new Promise<{ agents: Agent[]; unsent: [] }>((resolve) => {
          answers.push((agent) => resolve({ agents: [agent], unsent: [] }));
        }),
    });
    const stop = observer.subscribe(() => undefined);
    expect(answers).toHaveLength(1);

    applyAgent(queryClient, 'acme', { type: 'agent', agent: agentThat('working'), news: null });
    answers[0]?.(agentThat('idle'));
    await Bun.sleep(5);
    expect(answers).toHaveLength(2);
    answers[1]?.(agentThat('working'));
    await Bun.sleep(5);
    expect(observer.getCurrentResult().data?.agents[0]?.state).toBe('working');
    stop();
  });
}
