import type { TodayResponse } from '@eng/contracts';

/** What Today puts first, and the number beside its name. Ready changes wait for someone else. */
export function whatNeedsYou({ needsYou, myChangesActivity }: TodayResponse) {
  const { agents, questions, followUpsDue, blockers } = needsYou;
  const changes = myChangesActivity.filter(({ attention }) =>
    attention.some((reason) => reason !== 'ready'),
  );
  const count = [agents, questions, followUpsDue, blockers, changes].flat().length;
  return { changes, count };
}
