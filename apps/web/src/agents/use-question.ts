import { type Agent, readQuestionRoute } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { hubQuery } from '../hub/queries';

/** One can be answered elsewhere, and the next one comes without any other news. */
const lookEveryMs = 2_000;
/** A command takes a moment to open something. */
const lookSoonMs = 500;
const opensWithinMs = 8_000;
/** Somebody may open something in the terminal. */
const lookSometimesMs = 15_000;

/**
 * What an agent asks, or what a command shows. `look` is for after a command was sent, as nothing
 * tells that it opened something.
 */
export function useQuestion(workspaceId: string, agent: Agent) {
  const { id: agentId, state, turn } = agent;
  const [isExpected, setExpected] = useState(false);
  const isAsking = state === 'needs_you' || state === 'unclear';
  const isOn = isAsking || state === 'idle' || state === 'done';
  const { queryKey, ...asking } = hubQuery(readQuestionRoute, { params: { workspaceId, agentId } });
  const query = useQuery({
    ...asking,
    queryKey: [...queryKey, turn, isAsking],
    enabled: isOn,
    refetchInterval: ({ state: { data } }) =>
      data?.question || isAsking ? lookEveryMs : isExpected ? lookSoonMs : lookSometimesMs,
  });
  const question = isOn ? query.data?.question : undefined;
  const hasQuestion = Boolean(question);

  useEffect(() => {
    if (!isExpected) return;
    const timer = setTimeout(() => setExpected(false), hasQuestion ? 0 : opensWithinMs);
    return () => clearTimeout(timer);
  }, [isExpected, hasQuestion]);

  return { query, question, look: () => setExpected(true) };
}

export type AskedQuestion = ReturnType<typeof useQuestion>;
