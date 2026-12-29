import type {
  LinkedChange,
  listTicketsRoute,
  RouteResponse,
  TicketDetail,
  TicketRecord,
  TicketStatusCategory,
  TicketSummary,
} from '@eng/contracts';
import type { Clock } from '../ports/clock';
import type { OpenIssueTracker, TrackerTicket } from '../ports/issue-tracker';
import type { StoredTimeEntry } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { connectionAt, fromIssueTracker, openJiraAccount } from './jira-account';
import { listDayNotes } from './notes';
import { rememberJiraTicket, rememberJiraTickets } from './ticket-cache';
import {
  entryDurationSeconds,
  newestFirst,
  normalizeTimeZone,
  projectForTicket,
} from './time-math';
import { settleStrayTimers, toTimeEntry } from './timer';
import type { TodayServices } from './today';
import type { Workflows } from './workflows';

export interface TicketServices {
  openIssueTracker: OpenIssueTracker;
  clock: Clock;
}

/** The user's open tickets on one Jira site, last changed first, and how their projects work. */
export async function listTickets(
  workspace: WorkspaceContext,
  { openIssueTracker, clock, workflows }: TicketServices & { workflows: Workflows },
  connectionId: string,
  readWorkflowsAgain = false,
): Promise<Result<RouteResponse<typeof listTicketsRoute>>> {
  const account = openJiraAccount(workspace, openIssueTracker, connectionId);
  if (!account.ok) return account;
  const { tracker, site } = account.value;
  const listed = await tracker.listAssigned();
  if (!listed.ok) return fromIssueTracker(listed.problem);
  rememberJiraTickets(workspace, connectionId, listed.value.tickets, {
    fromAssignedList: true,
    nowMs: clock.now().getTime(),
  });
  const summarise = ticketSummariser(workspace, clock, connectionId, site);
  const tickets = listed.value.tickets
    .map(({ inCurrentSprint, ...ticket }) => ({ ...summarise(ticket), inCurrentSprint }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const projectKeys = [...new Set(tickets.map(({ projectKey }) => projectKey))];
  const read = await Promise.all(
    projectKeys.map((key) =>
      workflows.read(workspace, connectionId, tracker, key, readWorkflowsAgain),
    ),
  );
  return done({
    tickets,
    complete: listed.value.complete,
    sprintsRead: listed.value.sprintsRead,
    workflows: read.map(({ workflow }) => workflow),
    workflowsPending: read.some(({ pending }) => pending),
  });
}

/** What Jira says about a ticket. */
export async function readTicket(
  workspace: WorkspaceContext,
  { openIssueTracker, clock }: TicketServices,
  connectionId: string,
  rawKey: string,
): Promise<Result<TicketDetail>> {
  const account = openJiraAccount(workspace, openIssueTracker, connectionId);
  if (!account.ok) return account;
  const answer = await account.value.tracker.readTicket(rawKey.trim().toUpperCase());
  if (!answer.ok) return fromIssueTracker(answer.problem);
  rememberJiraTicket(workspace, connectionId, answer.value);
  const { description, comments, transitions, ...ticket } = answer.value;
  const summarise = ticketSummariser(workspace, clock, connectionId, account.value.site);
  return done({ ...summarise(ticket), description, comments, transitions });
}

/** What the hub itself knows about a ticket, which it can show without Jira. */
export function readTicketRecord(
  services: TodayServices,
  workspace: WorkspaceContext,
  {
    ticketKey,
    connectionId,
    tz,
  }: { ticketKey: string; connectionId?: string | undefined; tz?: string | undefined },
): TicketRecord {
  settleStrayTimers(services, workspace);
  const nowMs = services.clock.now().getTime();
  const entries = newestFirst(
    entriesOn(workspace, connectionId).filter((entry) => entry.ticketKey === ticketKey),
    normalizeTimeZone(tz),
  );
  return {
    summary: entries.find(({ ticketSummary }) => ticketSummary)?.ticketSummary ?? null,
    projectName: projectForTicket(ticketKey, workspace.projects.list())?.repository ?? null,
    trackedSeconds: entries.reduce((sum, entry) => sum + entryDurationSeconds(entry, nowMs), 0),
    linkedChanges: findLinkedChanges(workspace, ticketKey),
    linkedAgents: services
      .listAgents(workspace)
      .filter(({ source }) => source?.kind === 'ticket' && source.ticketKey === ticketKey)
      .map(({ id, title, state }) => ({ id, title, state })),
    timeEntries: entries.map((entry) => toTimeEntry(workspace, entry)),
    notes: listDayNotes(workspace, { includeResolved: true }).filter(
      (note) => note.ticketKey === ticketKey,
    ),
  };
}

export async function transitionTicket(
  workspace: WorkspaceContext,
  { openIssueTracker }: TicketServices,
  connectionId: string,
  rawKey: string,
  transitionId: string,
): Promise<Result<{ status: string; statusCategory: TicketStatusCategory }>> {
  const ticketKey = rawKey.trim().toUpperCase();
  const account = openJiraAccount(workspace, openIssueTracker, connectionId);
  if (!account.ok) return account;
  const { tracker, site } = account.value;
  const current = await tracker.readTicket(ticketKey);
  if (!current.ok) return fromIssueTracker(current.problem);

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
  return done({ status: chosen.toStatus, statusCategory: chosen.toCategory });
}

/** Two sites can have the same ticket key. Entries whose site isn't known count for both. */
function entriesOn(
  workspace: WorkspaceContext,
  connectionId: string | undefined,
): StoredTimeEntry[] {
  return workspace.timeEntries.list().filter(({ site }) => {
    const known = connectionId && site && connectionAt(workspace, site);
    return !known || known.id === connectionId;
  });
}

function ticketSummariser(
  workspace: WorkspaceContext,
  clock: Clock,
  connectionId: string,
  site: string,
): (ticket: TrackerTicket) => TicketSummary {
  const projects = workspace.projects.list();
  const nowMs = clock.now().getTime();
  const tracked = new Map<string, number>();
  for (const entry of entriesOn(workspace, connectionId)) {
    const seconds = entryDurationSeconds(entry, nowMs);
    tracked.set(entry.ticketKey, (tracked.get(entry.ticketKey) ?? 0) + seconds);
  }
  return (ticket) => {
    const project = projectForTicket(ticket.key, projects);
    return {
      ...ticket,
      projectName: project?.repository ?? null,
      projectId: project?.id ?? null,
      trackedSeconds: tracked.get(ticket.key) ?? 0,
      connectionId,
      site,
    };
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
