import type { ListedTicket } from '@eng/contracts';
import { useState } from 'react';
import { z } from 'zod';
import { words } from '../shared/browser-memory';
import { statusId } from './status-order';

const filtersSchema = z.object({
  sprint: z.boolean(),
  /** The ID of a status, as `statusId` gives it. */
  status: z.string().nullable(),
  project: z.string().nullable(),
  text: z.string(),
});

export type TicketFilters = z.infer<typeof filtersSchema>;

const usual: TicketFilters = { sprint: true, status: null, project: null, text: '' };
export const noFilters: TicketFilters = { ...usual, sprint: false };

const saved = (workspaceId: string) => words(`ticket-filters.${workspaceId}`);

/** Kept in this browser for each workspace. */
export function useTicketFilters(workspaceId: string) {
  const [filters, setFilters] = useState(() => read(workspaceId));
  return {
    filters,
    change(next: Partial<TicketFilters>) {
      const changed = { ...filters, ...next };
      saved(workspaceId).remember(JSON.stringify(changed));
      setFilters(changed);
    },
  };
}

function read(workspaceId: string): TicketFilters {
  try {
    return filtersSchema.parse(JSON.parse(saved(workspaceId).read()));
  } catch {
    return usual;
  }
}

/** Every word has to be in the key or the title. */
export function matchesText(text: string, key: string, title: string | null): boolean {
  const searched = `${key} ${title ?? ''}`.toLowerCase();
  return text
    .toLowerCase()
    .split(/\s+/)
    .every((word) => searched.includes(word));
}

/** `isSprintKnown` is false for tickets of a site that didn't say, which the sprint can't hide. */
export function filterTickets(
  tickets: readonly ListedTicket[],
  { sprint, status, project, text }: TicketFilters,
  isSprintKnown: (ticket: ListedTicket) => boolean,
): ListedTicket[] {
  return tickets.filter(
    (ticket) =>
      (!sprint || ticket.inCurrentSprint || !isSprintKnown(ticket)) &&
      (status === null || statusId(ticket.status) === status) &&
      (project === null || ticket.projectKey === project) &&
      matchesText(text, ticket.key, ticket.summary),
  );
}
