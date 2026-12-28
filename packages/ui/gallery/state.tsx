import { createContext, type ReactNode, use, useState } from 'react';

export type Decision = 'accepted' | 'dismissed';

interface Timer {
  ticket: string;
  startedAt: number;
}

function useSampleState() {
  const [decisions, setDecisions] = useState<Record<string, Decision | undefined>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [agents, setAgents] = useState<Record<string, 'working' | 'stopped'>>({});
  const [timer, setTimer] = useState<Timer | undefined>(() => ({
    ticket: 'SHOP-412',
    startedAt: Date.now() - 42 * 60_000,
  }));

  return {
    decisions,
    decide: (finding: string, decision: Decision | undefined) =>
      setDecisions((all) => ({ ...all, [finding]: decision })),
    comments,
    editComment: (finding: string, text: string) =>
      setComments((all) => ({ ...all, [finding]: text })),
    statuses,
    moveTicket: (ticket: string, status: string) =>
      setStatuses((all) => ({ ...all, [ticket]: status })),
    agents,
    setAgent: (agent: string, state: 'working' | 'stopped') =>
      setAgents((all) => ({ ...all, [agent]: state })),
    timer,
    startTimer: (ticket: string) => setTimer({ ticket, startedAt: Date.now() }),
    stopTimer: () => setTimer(undefined),
  };
}

const Sample = createContext<ReturnType<typeof useSampleState> | undefined>(undefined);

/** What is done in the sample lasts until the page is loaded again. */
export function SampleState({ children }: { children: ReactNode }) {
  return <Sample value={useSampleState()}>{children}</Sample>;
}

export function useSample() {
  const sample = use(Sample);
  if (!sample) throw new Error('useSample needs SampleState around it');
  return sample;
}
