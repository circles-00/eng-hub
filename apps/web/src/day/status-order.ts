import type { ProjectWorkflow, TicketStatus, TicketStatusCategory } from '@eng/contracts';

const categories: readonly TicketStatusCategory[] = ['todo', 'in_progress', 'done'];
const rank = ({ category }: TicketStatus) => categories.indexOf(category);

/** Statuses of different projects and sites count as the same when they have the same name. */
export const statusId = (name: string) => name.trim().toLowerCase();

/**
 * One order for the statuses of every project. The longest workflow comes first. The others are
 * fitted into it: each status keeps its place between its own neighbours, and among those by
 * category. `present` are statuses that no workflow has to name.
 */
export function orderStatuses(
  workflows: readonly ProjectWorkflow[],
  present: readonly TicketStatus[],
): string[] {
  const order: TicketStatus[] = [];
  const longestFirst = [...workflows].sort(
    (a, b) => b.statuses.length - a.statuses.length || (a.projectKey < b.projectKey ? -1 : 1),
  );
  for (const { statuses } of longestFirst) fitIn(order, statuses);
  for (const status of present) fitIn(order, [status]);
  return order.map(({ name }) => statusId(name));
}

function fitIn(order: TicketStatus[], sequence: readonly TicketStatus[]): void {
  const placeOf = ({ name }: TicketStatus) =>
    order.findIndex((status) => statusId(status.name) === statusId(name));
  let earliest = 0;
  sequence.forEach((status, index) => {
    const known = placeOf(status);
    if (known >= 0) {
      earliest = Math.max(earliest, known + 1);
      return;
    }
    const next = sequence
      .slice(index + 1)
      .map(placeOf)
      .find((place) => place >= earliest);
    const latest = next ?? order.length;
    const later = order.findIndex(
      (other, place) => place >= earliest && place < latest && rank(other) > rank(status),
    );
    const place = later >= 0 ? later : latest;
    order.splice(place, 0, status);
    earliest = place + 1;
  });
}
