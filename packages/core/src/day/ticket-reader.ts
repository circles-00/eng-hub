import type { OpenIssueTracker } from '../ports/issue-tracker';
import type { TicketReader } from '../ports/review-engine';
import { listJiraConnections, openJiraAccount } from './jira-account';
import { rememberJiraTicket } from './ticket-cache';

/**
 * Reads the ticket of a change for its review, from the workspace's Jira sites. Two sites can have
 * the same key. Then nobody knows which is meant, and a review against the wrong one would mislead.
 */
export function createTicketReader(openIssueTracker: OpenIssueTracker): TicketReader {
  return {
    async read(workspace, ticketKey) {
      const found = await Promise.all(
        listJiraConnections(workspace).map(async ({ connection }) => {
          const account = openJiraAccount(workspace, openIssueTracker, connection.id);
          if (!account.ok) return 'unknown';
          const answer = await account.value.tracker.readTicket(ticketKey);
          if (answer.ok) {
            rememberJiraTicket(workspace, connection.id, answer.value);
            return answer.value;
          }
          return answer.problem.kind === 'not_found' ? 'missing' : 'unknown';
        }),
      );
      const [ticket, another] = found.filter((answer) => answer !== 'missing');
      if (!ticket || ticket === 'unknown' || another) return null;
      const { key, summary, description, comments } = ticket;
      return {
        key,
        title: summary,
        description,
        comments: comments.map(({ author, body }) => ({ author, body })),
      };
    },
  };
}
