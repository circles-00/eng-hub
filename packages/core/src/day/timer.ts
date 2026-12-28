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
import { listJiraConnections } from './jira-account';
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

export function syncStatusOf(entry: StoredTimeEntry): TimeEntrySyncStatus {
  if (!entry.worklog) return 'unsent';
  return worklogFingerprint(entry) === entry.worklog.fingerprint ? 'synced' : 'modified';
}

export function toTimeEntry(entry: StoredTimeEntry): TimeEntry {
  return {
    id: entry.id,
    ticketKey: entry.ticketKey,
    ticketSummary: entry.ticketSummary,
    startedAt: entry.startedAt,
    endedAt: entry.endedAt,
    comment: entry.comment,
    worklogId: entry.worklog?.id ?? null,
    worklogConnectionId: entry.worklog?.connectionId ?? null,
    syncStatus: syncStatusOf(entry),
    lastSyncedAt: entry.worklog?.syncedAt ?? null,
  };
}

/** Reads the single active timer across all workspaces, clearing any stale pointer safely. */
export function readRunningTimer({
  runningTimer,
  workspaces,
  contexts,
}: Pick<TimerServices, 'runningTimer' | 'workspaces' | 'contexts'>): RunningTimer | null {
  const pointer = runningTimer.read();
  if (!pointer) return null;
  const workspace = workspaces.find(pointer.workspaceId);
  if (!workspace) {
    runningTimer.clear();
    return null;
  }
  let context: WorkspaceContext;
  try {
    context = contexts.open(pointer.workspaceId);
  } catch (error) {
    if (error instanceof WorkspaceDamaged) {
      runningTimer.clear();
      return null;
    }
    throw error;
  }
  const entry = context.timeEntries.find(pointer.entryId);
  if (!entry || entry.endedAt !== null) {
    runningTimer.clear();
    return null;
  }
  return {
    workspaceId: workspace.id,
    workspaceName: workspace.name,
    entryId: entry.id,
    ticketKey: entry.ticketKey,
    ticketSummary: entry.ticketSummary,
    startedAt: entry.startedAt,
  };
}

/** Stops the currently running timer (if any) in its own workspace database and clears the pointer. */
export function stopRunningTimer(services: TimerServices): { stopped: StoppedTimerNotice | null } {
  const active = readRunningTimer(services);
  if (!active) return { stopped: null };

  const now = services.clock.now();
  const context = services.contexts.open(active.workspaceId);
  const entry = context.timeEntries.find(active.entryId);
  if (!entry || entry.endedAt !== null) {
    services.runningTimer.clear();
    return { stopped: null };
  }

  const startMs = Date.parse(entry.startedAt);
  const endedAt = new Date(Math.max(startMs, now.getTime())).toISOString();
  const updated: StoredTimeEntry = { ...entry, endedAt };
  context.timeEntries.save(updated);
  services.runningTimer.clear();

  return {
    stopped: {
      workspaceId: active.workspaceId,
      workspaceName: active.workspaceName,
      entryId: active.entryId,
      ticketKey: active.ticketKey,
      durationSeconds: entryDurationSeconds(updated, now.getTime()),
    },
  };
}

/**
 * Starts a timer on a ticket in one workspace.
 * Enforces at most one running timer across ALL workspaces: if another timer is active
 * (even in a different workspace), stops it first, saves its end time in its workspace DB,
 * and returns a notice describing what was stopped.
 */
export function startTimer(
  services: TimerServices,
  workspaceId: string,
  input: { ticketKey: string; ticketSummary?: string | undefined },
): Result<{ timer: RunningTimer; stopped: StoppedTimerNotice | null }> {
  const workspace = services.workspaces.find(workspaceId);
  if (!workspace) return refused('not_found', 'This workspace does not exist.');
  if (workspace.archived) return refused('conflict', 'This workspace is archived.');

  const ticketKey = input.ticketKey.trim().toUpperCase();
  const current = readRunningTimer(services);
  if (current && current.workspaceId === workspaceId && current.ticketKey === ticketKey) {
    return done({ timer: current, stopped: null });
  }

  const { stopped } = current ? stopRunningTimer(services) : { stopped: null };
  const context = services.contexts.open(workspaceId);
  const nowIso = services.clock.now().toISOString();
  const entry: StoredTimeEntry = {
    id: newId(),
    ticketKey,
    ticketSummary: input.ticketSummary?.trim() || null,
    startedAt: nowIso,
    endedAt: null,
    comment: '',
    worklog: null,
  };
  context.timeEntries.save(entry);
  services.runningTimer.set({ workspaceId, entryId: entry.id });

  return done({
    timer: {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      entryId: entry.id,
      ticketKey: entry.ticketKey,
      ticketSummary: entry.ticketSummary,
      startedAt: entry.startedAt,
    },
    stopped,
  });
}

export function listTimeSummary(
  services: TimerServices,
  workspace: WorkspaceContext,
  query: { tz?: string | undefined; date?: string | undefined },
): TimeSummary {
  const timeZone = normalizeTimeZone(query.tz);
  const now = services.clock.now();
  const nowMs = now.getTime();
  const date = query.date ?? localDateString(now, timeZone);
  const day = dayWindowUtcMs(date, timeZone);
  const week = weekWindowUtcMs(date, timeZone);

  const stored = workspace.timeEntries.list();
  const projects = workspace.projects.list();
  const sorted = [...stored].sort((a, b) => b.startedAt.localeCompare(a.startedAt));

  return {
    date,
    weekStart: week.weekStart,
    weekEnd: week.weekEnd,
    timeZone,
    entries: sorted.map(toTimeEntry),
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
    worklog: null,
  };
  workspace.timeEntries.save(entry);
  return done(toTimeEntry(entry));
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
  if (existing.worklog && nextTicketKey !== existing.ticketKey) {
    return refused(
      'conflict',
      `This entry is already logged on ${existing.ticketKey} in Jira. Keep that ticket key, or add a new entry for ${nextTicketKey}.`,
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

  return done(toTimeEntry(updated));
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
