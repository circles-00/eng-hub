import type { ListedTicket, TicketDetail } from '@eng/contracts';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { listJiraConnections } from './jira-account';
import { listTickets, readTicket, type TicketServices } from './tickets';
import type { Workflows } from './workflows';

export interface FoundTickets {
  tickets: ListedTicket[];
  /** Jira sites whose tickets are missing here, and why. */
  problems: { site: string; problem: string }[];
}

/** The user's tickets on every Jira site of the workspace, last changed first. */
export async function findTickets(
  workspace: WorkspaceContext,
  services: TicketServices & { workflows: Workflows },
  search = '',
): Promise<FoundTickets> {
  const answers = await Promise.all(
    listJiraConnections(workspace).map(async ({ connection, site }) => ({
      site,
      listed: await listTickets(workspace, services, connection.id),
    })),
  );
  const words = search.toLowerCase().split(/\s+/);
  return {
    tickets: answers
      .flatMap(({ listed }) => (listed.ok ? listed.value.tickets : []))
      .filter(({ key, summary, status }) => {
        const text = `${key} ${summary} ${status}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    problems: answers.flatMap(({ site, listed }) =>
      listed.ok ? [] : [{ site, problem: listed.problem.message }],
    ),
  };
}

/** Reads a ticket by its key alone. Two sites can have the same one, and then it has to be said. */
export async function findTicket(
  workspace: WorkspaceContext,
  services: TicketServices,
  { ticketKey, connectionId }: { ticketKey: string; connectionId?: string | undefined },
): Promise<Result<TicketDetail>> {
  if (connectionId) return readTicket(workspace, services, connectionId, ticketKey);
  const sites = listJiraConnections(workspace);
  if (sites.length === 0) return refused('not_found', 'This workspace has no Jira connection.');
  const answers = await Promise.all(
    sites.map(({ connection }) => readTicket(workspace, services, connection.id, ticketKey)),
  );
  const found = answers.flatMap((answer) => (answer.ok ? [answer.value] : []));
  const [ticket, another] = found;
  if (another) {
    const choices = found.map((each) => `${each.connectionId} for ${each.site}`).join(', ');
    return refused(
      'conflict',
      `More than one Jira site has ${ticketKey}. Say which one with connectionId: ${choices}.`,
    );
  }
  if (ticket) return done(ticket);
  const failed = answers.find((answer) => !answer.ok && answer.problem.code !== 'not_found');
  return failed ?? refused('not_found', `Jira has no ticket ${ticketKey} that you can see.`);
}
