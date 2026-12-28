import type {
  IssueTracker,
  IssueTrackerProblem,
  IssueTrackerResult,
  MarkedWorklog,
  TrackerTicketDetail,
  TrackerUser,
  TrackerWorklog,
  WorklogInput,
} from '@eng/core';
import { type JiraWorld, nextWorklogId, type WorldJiraTicket } from './jira-world';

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

  function gaveUp() {
    const message = `Jira (${siteHost}) returned an error (status 504).`;
    return { ok: false, problem: { kind: 'unreachable', message } } as const;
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
        .filter((ticket) => ticket.assignedToMe && ticket.statusCategory !== 'done')
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(toTicket);
      return { ok: true, value: { tickets, complete: true } };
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
            message: `Jira (${siteHost}) could not find that ticket or worklog.`,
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
            message: `Jira (${siteHost}) could not find that ticket or worklog.`,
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

    async addWorklog(
      key: string,
      input: WorklogInput,
      marker: string,
    ): Promise<IssueTrackerResult<TrackerWorklog>> {
      const blocked = guard();
      if (blocked) return blocked;
      if (world.failWorklogForKey === key) {
        return {
          ok: false,
          problem: {
            kind: 'unreachable',
            message: `Jira (${siteHost}) returned an error (status 503).`,
          },
        };
      }
      const ticket = world.tickets.get(key);
      if (!ticket) {
        return {
          ok: false,
          problem: {
            kind: 'not_found',
            message: `Jira (${siteHost}) could not find that ticket or worklog.`,
          },
        };
      }
      if (input.timeSpentSeconds < 60) {
        return {
          ok: false,
          problem: {
            kind: 'refused',
            message: `Jira (${siteHost}) refused this: timeSpentSeconds must be at least 60.`,
          },
        };
      }
      const worklog: TrackerWorklog = {
        id: nextWorklogId(world),
        startedAt: new Date(input.startedAt).toISOString(),
        timeSpentSeconds: input.timeSpentSeconds,
        comment: input.comment.trim(),
      };
      ticket.worklogs.push({ ...worklog, marker });
      return world.loseAnswerForKey === key ? gaveUp() : { ok: true, value: worklog };
    },

    async listWorklogs(key: string): Promise<IssueTrackerResult<MarkedWorklog[]>> {
      const blocked = guard();
      if (blocked) return blocked;
      const ticket = world.tickets.get(key);
      if (!ticket) {
        return {
          ok: false,
          problem: {
            kind: 'not_found',
            message: `Jira (${siteHost}) could not find that ticket or worklog.`,
          },
        };
      }
      return { ok: true, value: structuredClone(ticket.worklogs) };
    },

    async updateWorklog(
      key: string,
      worklogId: string,
      input: WorklogInput,
    ): Promise<IssueTrackerResult<TrackerWorklog>> {
      const blocked = guard();
      if (blocked) return blocked;
      if (world.failWorklogForKey === key) {
        return {
          ok: false,
          problem: {
            kind: 'unreachable',
            message: `Jira (${siteHost}) returned an error (status 503).`,
          },
        };
      }
      const ticket = world.tickets.get(key);
      const existing = ticket?.worklogs.find((item) => item.id === worklogId);
      if (!ticket || !existing) {
        return {
          ok: false,
          problem: {
            kind: 'not_found',
            message: `Jira (${siteHost}) could not find that ticket or worklog.`,
          },
        };
      }
      if (input.timeSpentSeconds < 60) {
        return {
          ok: false,
          problem: {
            kind: 'refused',
            message: `Jira (${siteHost}) refused this: timeSpentSeconds must be at least 60.`,
          },
        };
      }
      existing.startedAt = new Date(input.startedAt).toISOString();
      existing.timeSpentSeconds = input.timeSpentSeconds;
      existing.comment = input.comment.trim();
      if (world.loseAnswerForKey === key) return gaveUp();
      const { marker: _, ...worklog } = existing;
      return { ok: true, value: worklog };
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
