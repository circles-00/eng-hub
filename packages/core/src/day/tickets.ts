import type {
  JiraSourceStatus,
  LinkedChange,
  TicketDetail,
  TicketStatusCategory,
  TicketSummary,
} from '@eng/contracts';
import type { Clock } from '../ports/clock';
import type { OpenIssueTracker, TrackerTicket } from '../ports/issue-tracker';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { fromIssueTracker, listJiraConnections, openJiraAccount } from './jira-account';
import { listDayNotes } from './notes';
import { entryDurationSeconds, projectForTicket } from './time-math';
import { toTimeEntry } from './timer';

const categoryOrder: Record<TicketStatusCategory, number> = {
  in_progress: 0,
  todo: 1,
  done: 2,
};

export async function listTickets(
  workspace: WorkspaceContext,
  openIssueTracker: OpenIssueTracker,
  clock: Clock,
): Promise<{ tickets: TicketSummary[]; sources: JiraSourceStatus[] }> {
  const jiraConnections = listJiraConnections(workspace);
  const projects = workspace.projects.list();
  const entries = workspace.timeEntries.list();
  const nowMs = clock.now().getTime();

  const trackedByKey = new Map<string, number>();
  for (const entry of entries) {
    const seconds = entryDurationSeconds(entry, nowMs);
    trackedByKey.set(entry.ticketKey, (trackedByKey.get(entry.ticketKey) ?? 0) + seconds);
  }

  const results = await Promise.all(
    jiraConnections.map(async ({ connection, site }) => {
      const account = openJiraAccount(workspace, openIssueTracker, connection.id);
      if (!account.ok) {
        return {
          tickets: [] as TicketSummary[],
          source: {
            connectionId: connection.id,
            label: connection.label,
            site,
            problem: account.problem.message,
          },
        };
      }
      const listed = await account.value.tracker.listAssigned();
      if (!listed.ok) {
        return {
          tickets: [] as TicketSummary[],
          source: {
            connectionId: connection.id,
            label: connection.label,
            site,
            problem: listed.problem.message,
          },
        };
      }
      return {
        tickets: listed.value.map((ticket) =>
          enrichTicket(ticket, connection.id, site, projects, trackedByKey),
        ),
        source: {
          connectionId: connection.id,
          label: connection.label,
          site,
          problem: null,
        },
      };
    }),
  );

  const tickets = results
    .flatMap((result) => result.tickets)
    .sort(
      (a, b) =>
        categoryOrder[a.statusCategory] - categoryOrder[b.statusCategory] ||
        a.status.localeCompare(b.status) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  const sources = results.map((result) => result.source);
  return { tickets, sources };
}

export async function readTicket(
  workspace: WorkspaceContext,
  openIssueTracker: OpenIssueTracker,
  clock: Clock,
  rawKey: string,
): Promise<Result<TicketDetail>> {
  const ticketKey = rawKey.trim().toUpperCase();
  const jiraConnections = listJiraConnections(workspace);
  if (jiraConnections.length === 0) {
    return refused('not_found', 'No Jira connection is configured in this workspace.');
  }

  let lastProblem: Result<TicketDetail> | undefined;
  for (const { connection, site } of jiraConnections) {
    const account = openJiraAccount(workspace, openIssueTracker, connection.id);
    if (!account.ok) {
      lastProblem = account;
      continue;
    }
    const answer = await account.value.tracker.readTicket(ticketKey);
    if (answer.ok) {
      return done(buildTicketDetail(workspace, clock, answer.value, connection.id, site));
    }
    if (answer.problem.kind !== 'not_found') {
      lastProblem = fromIssueTracker(answer.problem);
    }
  }

  return lastProblem ?? refused('not_found', `Ticket ${ticketKey} was not found in Jira.`);
}

export async function transitionTicket(
  workspace: WorkspaceContext,
  openIssueTracker: OpenIssueTracker,
  clock: Clock,
  rawKey: string,
  transitionId: string,
): Promise<Result<TicketDetail>> {
  const ticketKey = rawKey.trim().toUpperCase();
  const jiraConnections = listJiraConnections(workspace);
  if (jiraConnections.length === 0) {
    return refused('not_found', 'No Jira connection is configured in this workspace.');
  }

  let lastProblem: Result<TicketDetail> | undefined;
  for (const { connection, site } of jiraConnections) {
    const account = openJiraAccount(workspace, openIssueTracker, connection.id);
    if (!account.ok) {
      lastProblem = account;
      continue;
    }
    const { tracker } = account.value;
    const current = await tracker.readTicket(ticketKey);
    if (!current.ok) {
      if (current.problem.kind !== 'not_found') lastProblem = fromIssueTracker(current.problem);
      continue;
    }

    const chosen = current.value.transitions.find((item) => item.id === transitionId);
    if (!chosen) {
      return refused(
        'conflict',
        `That status change is no longer available for ${ticketKey}. Refresh and try again.`,
      );
    }

    const moved = await tracker.transitionTicket(ticketKey, transitionId);
    if (!moved.ok) return fromIssueTracker(moved.problem);

    workspace.audit.record(
      'ticket_status_changed',
      `${ticketKey}: ${current.value.status} to ${chosen.toStatus} on ${site}`,
    );

    const refreshed = await tracker.readTicket(ticketKey);
    if (!refreshed.ok) return fromIssueTracker(refreshed.problem);
    return done(buildTicketDetail(workspace, clock, refreshed.value, connection.id, site));
  }

  return lastProblem ?? refused('not_found', `Ticket ${ticketKey} was not found in Jira.`);
}

function enrichTicket(
  ticket: TrackerTicket,
  connectionId: string,
  site: string,
  projects: ReturnType<WorkspaceContext['projects']['list']>,
  trackedByKey: Map<string, number>,
): TicketSummary {
  const project = projectForTicket(ticket.key, projects);
  return {
    ...ticket,
    projectName: project?.repository ?? null,
    projectId: project?.id ?? null,
    trackedSeconds: trackedByKey.get(ticket.key) ?? 0,
    connectionId,
    site,
  };
}

function buildTicketDetail(
  workspace: WorkspaceContext,
  clock: Clock,
  detail: Awaited<ReturnType<ReturnType<OpenIssueTracker>['readTicket']>> extends infer R
    ? R extends { ok: true; value: infer V }
      ? V
      : never
    : never,
  connectionId: string,
  site: string,
): TicketDetail {
  const projects = workspace.projects.list();
  const nowMs = clock.now().getTime();
  const ticketEntries = workspace.timeEntries
    .list()
    .filter((entry) => entry.ticketKey === detail.key)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const trackedSeconds = ticketEntries.reduce(
    (sum, entry) => sum + entryDurationSeconds(entry, nowMs),
    0,
  );
  const project = projectForTicket(detail.key, projects);

  return {
    key: detail.key,
    summary: detail.summary,
    status: detail.status,
    statusCategory: detail.statusCategory,
    priority: detail.priority,
    issueType: detail.issueType,
    projectKey: detail.projectKey,
    projectName: project?.repository ?? null,
    projectId: project?.id ?? null,
    assignee: detail.assignee,
    updatedAt: detail.updatedAt,
    url: detail.url,
    trackedSeconds,
    connectionId,
    site,
    description: detail.description,
    comments: detail.comments,
    transitions: detail.transitions,
    linkedChanges: findLinkedChanges(workspace, detail.key),
    // Ready for S5 (Agents) to attach linked agents to tickets.
    linkedAgents: [],
    timeEntries: ticketEntries.map(toTimeEntry),
    notes: listDayNotes(workspace, { includeResolved: true }).filter(
      (note) => note.ticketKey === detail.key,
    ),
  };
}

function findLinkedChanges(workspace: WorkspaceContext, ticketKey: string): LinkedChange[] {
  const connectionsById = new Map(
    workspace.connections.list().map((connection) => [connection.id, connection]),
  );
  const pattern = new RegExp(`(?<![A-Z0-9])${escapeRegExp(ticketKey)}(?!\\d)`, 'i');
  const linked: LinkedChange[] = [];

  for (const change of workspace.changes.list()) {
    const connection = connectionsById.get(change.connectionId);
    if (!connection || (connection.service !== 'github' && connection.service !== 'gitlab')) {
      continue;
    }
    const { listed } = change;
    if (!pattern.test(listed.title) && !pattern.test(listed.sourceBranch)) continue;
    linked.push({
      id: change.id,
      repository: listed.repository,
      number: listed.number,
      title: listed.title,
      author: listed.author,
      service: connection.service,
      url: listed.url,
      checks: listed.checks,
    });
  }

  return linked.sort((a, b) => a.repository.localeCompare(b.repository) || a.number - b.number);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
