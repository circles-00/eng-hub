import type {
  IssueTracker,
  IssueTrackerProblem,
  IssueTrackerResult,
  TrackerTicketDetail,
  TrackerUser,
  TrackerWorkflow,
} from '@eng/core';
import { type JiraWorld, type WorldJiraTicket, worldBoards, worldStatuses } from './jira-world';

export function createFakeIssueTracker(world: JiraWorld): IssueTracker {
  const siteHost = hostOf(world.siteUrl);

  function outageProblem(): IssueTrackerProblem | undefined {
    switch (world.outage) {
      case 'token_refused':
        return {
          kind: 'token_refused',
          message: `Jira (${siteHost}) refused the email or API token. Replace the token in Connections.`,
        };
      case 'rate_limited':
        return {
          kind: 'rate_limited',
          message: `Jira (${siteHost}) asked the hub to slow down.`,
          retryAt: new Date(Date.now() + 60_000).toISOString(),
        };
      case 'down':
        return {
          kind: 'unreachable',
          message: `Jira (${siteHost}) returned an error (status 503).`,
        };
      case 'bad_json':
        return {
          kind: 'unexpected',
          message: `Jira (${siteHost}) sent an unexpected response (the answer).`,
        };
      default:
        return undefined;
    }
  }

  function guard(): { ok: false; problem: IssueTrackerProblem } | undefined {
    world.requests += 1;
    const problem = outageProblem();
    return problem ? { ok: false, problem } : undefined;
  }

  function toTicket(ticket: WorldJiraTicket) {
    return {
      key: ticket.key,
      summary: ticket.summary,
      status: ticket.status,
      statusCategory: ticket.statusCategory,
      priority: ticket.priority,
      issueType: ticket.issueType,
      projectKey: ticket.projectKey,
      assignee: ticket.assignee,
      updatedAt: ticket.updatedAt,
      url: `${world.siteUrl.replace(/\/+$/, '')}/browse/${encodeURIComponent(ticket.key)}`,
    };
  }

  return {
    async whoAmI(): Promise<IssueTrackerResult<TrackerUser>> {
      const blocked = guard();
      if (blocked) return blocked;
      return { ok: true, value: { ...world.user } };
    },

    async listAssigned() {
      const blocked = guard();
      if (blocked) return blocked;
      const tickets = [...world.tickets.values()]
        .map((ticket) => ({
          ticket,
          inCurrentSprint: world.hasSprintField && ticket.sprint === 'active',
        }))
        .filter(
          ({ ticket, inCurrentSprint }) =>
            ticket.assignedToMe && (ticket.statusCategory !== 'done' || inCurrentSprint),
        )
        .sort((a, b) => b.ticket.updatedAt.localeCompare(a.ticket.updatedAt))
        .map(({ ticket, inCurrentSprint }) => ({ ...toTicket(ticket), inCurrentSprint }));
      return { ok: true, value: { tickets, complete: true, sprintsRead: world.hasSprintField } };
    },

    async readWorkflow(projectKey: string): Promise<IssueTrackerResult<TrackerWorkflow>> {
      const blocked = guard();
      if (blocked) return blocked;
      if (world.boardAccess === 'down') {
        const message = `Jira (${siteHost}) returned an error (status 503).`;
        return { ok: false, problem: { kind: 'unreachable', message } };
      }
      const statuses = worldStatuses(world, projectKey);
      const board =
        world.boardAccess === 'allowed'
          ? worldBoards(world, projectKey).find((item) => item.projectKey === projectKey)
          : undefined;
      if (!board) {
        const byCategory = (['todo', 'in_progress', 'done'] as const).flatMap((category) =>
          statuses.filter((status) => status.category === category),
        );
        return { ok: true, value: { statuses: byCategory, hasSprints: null } };
      }
      return {
        ok: true,
        value: {
          statuses: board.columns
            .flatMap((column) => column.statuses)
            .flatMap((name) => statuses.find((status) => status.name === name) ?? []),
          hasSprints: board.sprints === 'some',
        },
      };
    },

    async readTicket(key: string): Promise<IssueTrackerResult<TrackerTicketDetail>> {
      const blocked = guard();
      if (blocked) return blocked;
      const ticket = world.tickets.get(key);
      if (!ticket) {
        return {
          ok: false,
          problem: {
            kind: 'not_found',
            message: `Jira (${siteHost}) could not find that ticket.`,
          },
        };
      }
      return {
        ok: true,
        value: {
          ...toTicket(ticket),
          description: ticket.description,
          comments: ticket.comments.map((comment) => ({ ...comment })),
          transitions: ticket.transitions
            .filter((transition) => transition.toStatus !== ticket.status)
            .map((transition) => ({ ...transition })),
        },
      };
    },

    async transitionTicket(key: string, transitionId: string): Promise<IssueTrackerResult<void>> {
      const blocked = guard();
      if (blocked) return blocked;
      const ticket = world.tickets.get(key);
      if (!ticket) {
        return {
          ok: false,
          problem: {
            kind: 'not_found',
            message: `Jira (${siteHost}) could not find that ticket.`,
          },
        };
      }
      const transition = ticket.transitions.find(
        (candidate) => candidate.id === transitionId && candidate.toStatus !== ticket.status,
      );
      if (!transition) {
        return {
          ok: false,
          problem: {
            kind: 'refused',
            message: `Jira (${siteHost}) refused this: Transition ${transitionId} is not valid.`,
          },
        };
      }
      ticket.status = transition.toStatus;
      ticket.statusCategory = transition.toCategory;
      return { ok: true, value: undefined };
    },
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
