import { type ListedTicket, type RecentTicket, ticketKeySchema } from '@eng/contracts';
import { matchesText } from './ticket-filters';

export interface TicketChoice {
  key: string;
  summary: string | null;
  /** Which Jira site it is on, when that is known. */
  connectionId: string | null;
  /** Why it is offered. */
  why: 'Recent' | 'Current sprint' | 'Not in your tickets' | null;
}

const mostChoices = 50;

export const choiceId = ({ key, connectionId }: Pick<TicketChoice, 'key' | 'connectionId'>) =>
  `${connectionId}/${key}`;

/** The tickets to log time on: recent ones, then the current sprint, then the rest. */
export function ticketChoices(
  recent: readonly RecentTicket[],
  listed: readonly ListedTicket[],
  text: string,
  /** The site of a key that isn't in the lists, when there is only one. */
  onlySite: string | null,
): TicketChoice[] {
  const all = new Map<string, TicketChoice>();
  const add = (choice: TicketChoice) => {
    if (!all.has(choiceId(choice))) all.set(choiceId(choice), choice);
  };
  for (const { ticketKey, ticketSummary, connectionId } of recent) {
    // An entry from before sites were remembered is of the listed ticket with its key.
    const ticket = listed.find(
      (item) => item.key === ticketKey && (connectionId ?? item.connectionId) === item.connectionId,
    );
    add({
      key: ticketKey,
      summary: ticket?.summary ?? ticketSummary,
      connectionId: ticket?.connectionId ?? connectionId,
      why: 'Recent',
    });
  }
  const inSprintFirst = [...listed].sort(
    (a, b) => Number(b.inCurrentSprint) - Number(a.inCurrentSprint),
  );
  for (const { key, summary, connectionId, inCurrentSprint } of inSprintFirst) {
    add({ key, summary, connectionId, why: inCurrentSprint ? 'Current sprint' : null });
  }

  const matching = [...all.values()]
    .filter(({ key, summary }) => matchesText(text, key, summary))
    .slice(0, mostChoices);
  const typed = ticketKeySchema.safeParse(text);
  if (!typed.success || matching.some(({ key }) => key === typed.data)) return matching;
  const other: TicketChoice = {
    key: typed.data,
    summary: null,
    connectionId: onlySite,
    why: 'Not in your tickets',
  };
  return [other, ...matching];
}
