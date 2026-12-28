import type {
  RunningTimer,
  StoppedTimerNotice,
  TimeEntry,
  TimeEntrySyncStatus,
  TimeSummary,
} from '@eng/contracts';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { RunningTimerRepository, WorkspaceRepository } from '../ports/hub-repositories';
import type { StoredTimeEntry } from '../ports/records';
import {
  type WorkspaceContext,
  type WorkspaceContexts,
  WorkspaceDamaged,
} from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { connectionAt, listJiraConnections, siteHostOf } from './jira-account';
import {
  computeTotals,
  dayWindowUtcMs,
  entryDurationSeconds,
  localDateString,
  normalizeTimeZone,
  weekWindowUtcMs,
} from './time-math';

export interface TimerServices {
  runningTimer: RunningTimerRepository;
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
  clock: Clock;
}

/** Fingerprint of the fields sent to Jira, so any later edit marks the entry modified. */
export function worklogFingerprint(
  entry: Pick<StoredTimeEntry, 'startedAt' | 'endedAt' | 'comment'>,
): string {
  const durationSeconds = entry.endedAt
    ? entryDurationSeconds(entry, Date.parse(entry.endedAt))
    : -1;
  return JSON.stringify({
    startedAt: new Date(entry.startedAt).toISOString(),
    durationSeconds,
    comment: entry.comment.trim(),
  });
}

/** What Jira has may be this entry, so it can't go to another site or ticket. */
export function isBound(entry: Pick<StoredTimeEntry, 'worklog' | 'attempt'>): boolean {
  return entry.worklog !== null || entry.attempt !== null;
}

export function syncStatusOf(entry: StoredTimeEntry): TimeEntrySyncStatus {
  if (!entry.worklog) return entry.attempt ? 'unconfirmed' : 'unsent';
  return worklogFingerprint(entry) === entry.worklog.fingerprint ? 'synced' : 'modified';
}

export function toTimeEntry(workspace: WorkspaceContext, entry: StoredTimeEntry): TimeEntry {
  const connection = entry.site && connectionAt(workspace, entry.site);
  return {
    id: entry.id,
    ticketKey: entry.ticketKey,
    ticketSummary: entry.ticketSummary,
    startedAt: entry.startedAt,
    endedAt: entry.endedAt,
    comment: entry.comment,
    worklogId: entry.worklog?.id ?? null,
    site:
      entry.site && (connection || isBound(entry))
        ? { connectionId: connection?.id ?? null, host: siteHostOf(entry.site.address) }
        : null,
    syncStatus: syncStatusOf(entry),
    lastSyncedAt: entry.worklog?.syncedAt ?? null,
  };
}

function openUnlessDamaged(
  contexts: WorkspaceContexts,
  workspaceId: string,
): WorkspaceContext | undefined {
  try {
    return contexts.open(workspaceId);
  } catch (error) {
    if (error instanceof WorkspaceDamaged) return undefined;
    throw error;
  }
}

/** Ends the timers that were stopped while their workspace couldn't be opened. */
function settleOwedStops({
  runningTimer,
  contexts,
}: Pick<TimerServices, 'runningTimer' | 'contexts'>): void {
  for (const { id, workspaceId, endedAt } of runningTimer.owedStops.list()) {
    const context = openUnlessDamaged(contexts, workspaceId);
    if (!context) continue;
    const entry = context.timeEntries.find(id);
    if (entry?.endedAt === null) context.timeEntries.save({ ...entry, endedAt });
    runningTimer.owedStops.remove(id);
  }
}

/** The one running timer. While its workspace is damaged none shows, but it is not forgotten. */
export function readRunningTimer({
  runningTimer,
  workspaces,
  contexts,
}: Pick<TimerServices, 'runningTimer' | 'workspaces' | 'contexts'>): RunningTimer | null {
  settleOwedStops({ runningTimer, contexts });
  const pointer = runningTimer.read();
  if (!pointer) return null;
  const workspace = workspaces.find(pointer.workspaceId);
  if (!workspace) {
    runningTimer.clear();
    return null;
  }
  const context = openUnlessDamaged(contexts, pointer.workspaceId);
  if (!context) return null;
  const entry = context.timeEntries.find(pointer.entryId);
  if (!entry || entry.endedAt !== null) {
    runningTimer.clear();
    return null;
  }
  return toRunningTimer(workspace, context, entry);
}

function toRunningTimer(
  { id, name }: { id: string; name: string },
  context: WorkspaceContext,
  entry: StoredTimeEntry,
): RunningTimer {
  return {
    workspaceId: id,
    workspaceName: name,
    entryId: entry.id,
    ticketKey: entry.ticketKey,
    ticketSummary: entry.ticketSummary,
    connectionId: (entry.site && connectionAt(context, entry.site)?.id) ?? null,
    startedAt: entry.startedAt,
  };
}

/**
 * A restored backup can hold entries that were running when it was made. The last one goes on when
 * no other timer runs. The others end where the next entry starts, as they would have done.
 */
export function settleStrayTimers(services: TimerServices, workspace: WorkspaceContext): void {
  const running = readRunningTimer(services);
  const pointer = services.runningTimer.read();
  const entries = workspace.timeEntries.list();
  const strays = entries
    .filter(({ id, endedAt }) => endedAt === null && id !== pointer?.entryId)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const last = pointer ? undefined : strays.pop();
  if (last) services.runningTimer.set({ workspaceId: workspace.id, entryId: last.id });
  const starts = [...entries, ...(running ? [running] : [])].map(({ startedAt }) => startedAt);
  for (const stray of strays) {
    const next = starts.filter((start) => start > stray.startedAt).sort()[0];
    const endedAt = next ?? services.clock.now().toISOString();
    workspace.timeEntries.save({ ...stray, endedAt });
  }
}

/** Stops the running timer, if any, in its own workspace. */
export function stopRunningTimer(services: TimerServices): { stopped: StoppedTimerNotice | null } {
  const { runningTimer, workspaces, contexts, clock } = services;
  const active = readRunningTimer(services);
  const pointer = runningTimer.read();
  const workspace = pointer && workspaces.find(pointer.workspaceId);
  if (!pointer || !workspace) return { stopped: null };

  const now = clock.now();
  const where = { workspaceId: workspace.id, workspaceName: workspace.name };
  if (!active) {
    runningTimer.owedStops.save({
      id: pointer.entryId,
      workspaceId: workspace.id,
      endedAt: now.toISOString(),
    });
    runningTimer.clear();
    return { stopped: { ...where, entry: null } };
  }

  const { timeEntries } = contexts.open(active.workspaceId);
  const entry = timeEntries.find(active.entryId);
  if (!entry) return { stopped: null };
  const endedAt = new Date(Math.max(Date.parse(entry.startedAt), now.getTime())).toISOString();
  timeEntries.save({ ...entry, endedAt });
  runningTimer.clear();
  const durationSeconds = entryDurationSeconds({ ...entry, endedAt }, now.getTime());
  return { stopped: { ...where, entry: { ticketKey: entry.ticketKey, durationSeconds } } };
}

/** Starts a timer on a ticket. At most one runs across all workspaces, so it stops the other. */
export function startTimer(
  services: TimerServices,
  workspaceId: string,
  input: {
    ticketKey: string;
    ticketSummary?: string | undefined;
    connectionId?: string | undefined;
  },
): Result<{ timer: RunningTimer; stopped: StoppedTimerNotice | null }> {
  const workspace = services.workspaces.find(workspaceId);
  if (!workspace) return refused('not_found', 'This workspace does not exist.');
  if (workspace.archived) return refused('conflict', 'This workspace is archived.');
  const context = services.contexts.open(workspaceId);
  const connection = input.connectionId ? context.connections.find(input.connectionId) : undefined;
  if (input.connectionId && !connection) {
    return refused('not_found', 'This connection does not exist in this workspace.');
  }

  const ticketKey = input.ticketKey.trim().toUpperCase();
  const current = readRunningTimer(services);
  const isSameSite =
    !connection || !current?.connectionId || current.connectionId === connection.id;
  if (current?.workspaceId === workspaceId && current.ticketKey === ticketKey && isSameSite) {
    return done({ timer: current, stopped: null });
  }

  const { stopped } = stopRunningTimer(services);
  const entry: StoredTimeEntry = {
    id: newId(),
    ticketKey,
    ticketSummary: input.ticketSummary?.trim() || null,
    startedAt: services.clock.now().toISOString(),
    endedAt: null,
    comment: '',
    site: connection?.address ? { connectionId: connection.id, address: connection.address } : null,
    worklog: null,
    attempt: null,
  };
  // In this order, so that a crash in between can't leave an entry running that nothing points to.
  services.runningTimer.set({ workspaceId, entryId: entry.id });
  context.timeEntries.save(entry);
  return done({ timer: toRunningTimer(workspace, context, entry), stopped });
}

export function listTimeSummary(
  services: TimerServices,
  workspace: WorkspaceContext,
  query: { tz?: string | undefined; date?: string | undefined },
): TimeSummary {
  settleStrayTimers(services, workspace);
  const timeZone = normalizeTimeZone(query.tz);
  const now = services.clock.now();
  const nowMs = now.getTime();
  const date = query.date ?? localDateString(now, timeZone);
  const day = dayWindowUtcMs(date, timeZone);
  const week = weekWindowUtcMs(date, timeZone);

  const stored = workspace.timeEntries.list();
  const projects = workspace.projects.list();
  const newestFirst = [...stored].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const entriesIn = ({ startMs, endMs }: { startMs: number; endMs: number }) =>
    newestFirst
      .filter(({ startedAt, endedAt }) => {
        const start = Date.parse(startedAt);
        const end = endedAt === null ? nowMs : Date.parse(endedAt);
        return start < endMs && (start >= startMs || end > startMs);
      })
      .map((entry) => toTimeEntry(workspace, entry));

  return {
    date,
    weekStart: week.weekStart,
    weekEnd: week.weekEnd,
    timeZone,
    dayEntries: entriesIn(day),
    weekEntries: entriesIn(week),
    running: readRunningTimer(services),
    dayTotals: computeTotals(stored, projects, day.startMs, day.endMs, nowMs),
    weekTotals: computeTotals(stored, projects, week.startMs, week.endMs, nowMs),
    jiraConnections: listJiraConnections(workspace).map(({ connection, site }) => ({
      id: connection.id,
      label: connection.label,
      site,
    })),
  };
}

export function addTimeEntry(
  workspace: WorkspaceContext,
  input: {
    ticketKey: string;
    ticketSummary?: string | undefined;
    startedAt: string;
    endedAt: string;
    comment?: string | undefined;
  },
): Result<TimeEntry> {
  const startMs = Date.parse(input.startedAt);
  const endMs = Date.parse(input.endedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return refused('invalid', 'End time must be after start time.');
  }
  const entry: StoredTimeEntry = {
    id: newId(),
    ticketKey: input.ticketKey.trim().toUpperCase(),
    ticketSummary: input.ticketSummary?.trim() || null,
    startedAt: new Date(startMs).toISOString(),
    endedAt: new Date(endMs).toISOString(),
    comment: input.comment?.trim() ?? '',
    site: null,
    worklog: null,
    attempt: null,
  };
  workspace.timeEntries.save(entry);
  return done(toTimeEntry(workspace, entry));
}

export function changeTimeEntry(
  runningTimer: RunningTimerRepository,
  workspace: WorkspaceContext,
  entryId: string,
  patch: {
    ticketKey?: string | undefined;
    ticketSummary?: string | null | undefined;
    startedAt?: string | undefined;
    endedAt?: string | undefined;
    comment?: string | undefined;
  },
): Result<TimeEntry> {
  const existing = workspace.timeEntries.find(entryId);
  if (!existing) return refused('not_found', 'This time entry does not exist in this workspace.');

  const nextTicketKey =
    patch.ticketKey !== undefined ? patch.ticketKey.trim().toUpperCase() : existing.ticketKey;
  const movesTicket = nextTicketKey !== existing.ticketKey;
  if (movesTicket && isBound(existing)) {
    return refused(
      'conflict',
      `This entry was already sent to ${existing.ticketKey} in Jira. Keep that ticket key, or add a new entry for ${nextTicketKey}.`,
    );
  }

  const nextStartedAt =
    patch.startedAt !== undefined ? new Date(patch.startedAt).toISOString() : existing.startedAt;
  const nextEndedAt =
    patch.endedAt !== undefined ? new Date(patch.endedAt).toISOString() : existing.endedAt;

  if (nextEndedAt !== null && Date.parse(nextEndedAt) <= Date.parse(nextStartedAt)) {
    return refused('invalid', 'End time must be after start time.');
  }

  const updated: StoredTimeEntry = {
    ...existing,
    ticketKey: nextTicketKey,
    site: movesTicket ? null : existing.site,
    ticketSummary:
      patch.ticketSummary !== undefined
        ? patch.ticketSummary?.trim() || null
        : existing.ticketSummary,
    startedAt: nextStartedAt,
    endedAt: nextEndedAt,
    comment: patch.comment !== undefined ? patch.comment.trim() : existing.comment,
  };

  workspace.timeEntries.save(updated);

  const pointer = runningTimer.read();
  if (
    pointer &&
    pointer.workspaceId === workspace.id &&
    pointer.entryId === entryId &&
    updated.endedAt !== null
  ) {
    runningTimer.clear();
  }

  return done(toTimeEntry(workspace, updated));
}

export function removeTimeEntry(
  runningTimer: RunningTimerRepository,
  workspace: WorkspaceContext,
  entryId: string,
): Result<{ done: true }> {
  const existing = workspace.timeEntries.find(entryId);
  if (!existing) return refused('not_found', 'This time entry does not exist in this workspace.');

  workspace.timeEntries.remove(entryId);
  const pointer = runningTimer.read();
  if (pointer && pointer.workspaceId === workspace.id && pointer.entryId === entryId) {
    runningTimer.clear();
  }
  return done({ done: true });
}
