import type { DayNote, ListedTicket, TimeEntry, TodayReviewItem } from '@eng/contracts';
import type { WorkspaceContext } from '../ports/workspace-context';
import { type FoundTickets, findTickets } from './find-tickets';
import type { TicketServices } from './tickets';
import {
  addCalendarDays,
  computeTotals,
  dayWindow,
  localDateString,
  normalizeTimeZone,
} from './time-math';
import { listTimeSummary } from './timer';
import { readToday, type TodayServices } from './today';
import type { Workflows } from './workflows';

/** After a weekend or a few days off, the last day at work is what counts as yesterday. */
const longestGapDays = 7;
const mostTickets = 10;

export interface Standup {
  yesterday: {
    date: string;
    totalSeconds: number;
    tickets: { ticket: string; seconds: number }[];
    entries: Pick<TimeEntry, 'ticketKey' | 'ticketSummary' | 'comment'>[];
    reviewsPosted: { repository: string; number: number; title: string }[];
    resolved: Pick<DayNote, 'kind' | 'text' | 'ticketKey'>[];
  };
  /** What was started comes first, then the rest of the sprint. */
  next: FoundTickets & { reviews: TodayReviewItem[] };
  /** Open blockers, risks, and what is waited on. */
  blocked: DayNote[];
}

/** What was done, what is next and what is in the way, from what the user tracked anyway. */
export async function readStandup(
  services: TodayServices & TicketServices & { workflows: Workflows },
  workspace: WorkspaceContext,
  query: { tz?: string | undefined },
): Promise<Standup> {
  const timeZone = normalizeTimeZone(query.tz);
  const today = localDateString(services.clock.now(), timeZone);
  const { openNotes, reviewsAwaiting } = readToday(services, workspace, { tz: timeZone });
  const { tickets, problems } = await findTickets(workspace, services);
  const isStarted = (ticket: ListedTicket) => ticket.statusCategory === 'in_progress';
  const date = lastWorkday(services, workspace, today, timeZone);
  return {
    yesterday: readDay(services, workspace, date, timeZone),
    next: {
      tickets: tickets
        .filter(({ statusCategory }) => statusCategory !== 'done')
        .sort(
          (a, b) =>
            Number(isStarted(b)) - Number(isStarted(a)) ||
            Number(b.inCurrentSprint) - Number(a.inCurrentSprint),
        )
        .slice(0, mostTickets),
      problems,
      reviews: reviewsAwaiting,
    },
    blocked: openNotes,
  };
}

function lastWorkday(
  { clock }: TodayServices,
  workspace: WorkspaceContext,
  today: string,
  timeZone: string,
): string {
  const entries = workspace.timeEntries.list();
  const nowMs = clock.now().getTime();
  for (let back = 1; back <= longestGapDays; back += 1) {
    const day = addCalendarDays(today, -back);
    if (computeTotals(entries, [], dayWindow(day, timeZone), nowMs).totalSeconds > 0) return day;
  }
  return addCalendarDays(today, -1);
}

function readDay(
  services: TodayServices,
  workspace: WorkspaceContext,
  date: string,
  timeZone: string,
): Standup['yesterday'] {
  const { dayEntries, dayTotals } = listTimeSummary(services, workspace, { tz: timeZone, date });
  const isThatDay = (at: string) => localDateString(new Date(at), timeZone) === date;
  return {
    date,
    totalSeconds: dayTotals.totalSeconds,
    tickets: dayTotals.byTicket.map(({ label, seconds }) => ({ ticket: label, seconds })),
    entries: dayEntries
      .filter(({ comment }) => comment !== '')
      .map(({ ticketKey, ticketSummary, comment }) => ({ ticketKey, ticketSummary, comment })),
    reviewsPosted: workspace.changes.list().flatMap(({ id, listed }) => {
      const posted = workspace.submissions
        .listFor(id)
        .some(({ state, startedAt }) => state === 'posted' && isThatDay(startedAt));
      const { repository, number, title } = listed;
      return posted ? [{ repository, number, title }] : [];
    }),
    resolved: workspace.dayNotes
      .list()
      .filter(({ resolvedAt }) => resolvedAt !== null && isThatDay(resolvedAt))
      .map(({ kind, text, ticketKey }) => ({ kind, text, ticketKey })),
  };
}
