import type {
  RecentTicket,
  RunningTimer,
  StoppedTimerNotice,
  TimeEntry,
  TimeSpent,
  TimeSummary,
} from '@eng/contracts';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { RunningTimerRepository, WorkspaceRepository } from '../ports/hub-repositories';
import type { ClockTime, DayTime, StoredTimeEntry } from '../ports/records';
import {
  type WorkspaceContext,
  type WorkspaceContexts,
  WorkspaceDamaged,
} from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { connectionAt } from './jira-account';
import {
  computeTotals,
  dayWindow,
  entryDurationSeconds,
  isInWindow,
  localDateString,
  newestFirst,
  normalizeTimeZone,
  type TimeWindow,
  weekWindow,
} from './time-math';

export interface TimerServices {
  runningTimer: RunningTimerRepository;
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
  clock: Clock;
}

type RunningEntry = StoredTimeEntry & ClockTime & { endedAt: null };

const isRunning = (entry: StoredTimeEntry): entry is RunningEntry =>
  entry.day === undefined && entry.endedAt === null;

export function toTimeEntry(workspace: WorkspaceContext, entry: StoredTimeEntry): TimeEntry {
  return {
    id: entry.id,
    ticketKey: entry.ticketKey,
    ticketSummary: entry.ticketSummary,
    spent:
      entry.day !== undefined
        ? { kind: 'day', day: entry.day, seconds: entry.seconds }
        : { kind: 'clock', startedAt: entry.startedAt, endedAt: entry.endedAt },
    comment: entry.comment,
    connectionId: connectionIdOf(workspace, entry),
  };
}

function connectionIdOf(workspace: WorkspaceContext, { site }: StoredTimeEntry): string | null {
  return (site && connectionAt(workspace, site)?.id) ?? null;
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
    if (entry && isRunning(entry)) context.timeEntries.save({ ...entry, endedAt });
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
  if (!entry || !isRunning(entry)) {
    runningTimer.clear();
    return null;
  }
  return toRunningTimer(workspace, context, entry);
}

function toRunningTimer(
  { id, name }: { id: string; name: string },
  context: WorkspaceContext,
  entry: RunningEntry,
): RunningTimer {
  return {
    workspaceId: id,
    workspaceName: name,
    entryId: entry.id,
    ticketKey: entry.ticketKey,
    ticketSummary: entry.ticketSummary,
    connectionId: connectionIdOf(context, entry),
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
    .filter(isRunning)
    .filter(({ id }) => id !== pointer?.entryId)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const last = pointer ? undefined : strays.pop();
  if (last) services.runningTimer.set({ workspaceId: workspace.id, entryId: last.id });
  const starts = [...entries, ...(running ? [running] : [])].flatMap(
    ({ startedAt }) => startedAt ?? [],
  );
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
  if (!entry || !isRunning(entry)) return { stopped: null };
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
  const site = siteOf(context, input.connectionId);
  if (!site.ok) return site;

  const ticketKey = input.ticketKey.trim().toUpperCase();
  const current = readRunningTimer(services);
  const isSameSite =
    !site.value || !current?.connectionId || current.connectionId === site.value.connectionId;
  if (current?.workspaceId === workspaceId && current.ticketKey === ticketKey && isSameSite) {
    return done({ timer: current, stopped: null });
  }

  const { stopped } = stopRunningTimer(services);
  const entry: RunningEntry = {
    id: newId(),
    ticketKey,
    ticketSummary: input.ticketSummary?.trim() || null,
    startedAt: services.clock.now().toISOString(),
    endedAt: null,
    comment: '',
    site: site.value,
  };
  // In this order, so that a crash in between can't leave an entry running that nothing points to.
  services.runningTimer.set({ workspaceId, entryId: entry.id });
  context.timeEntries.save(entry);
  return done({ timer: toRunningTimer(workspace, context, entry), stopped });
}

function siteOf(
  workspace: WorkspaceContext,
  connectionId: string | undefined,
): Result<StoredTimeEntry['site']> {
  if (!connectionId) return done(null);
  const connection = workspace.connections.find(connectionId);
  if (!connection) return refused('not_found', 'This connection does not exist in this workspace.');
  return done(connection.address ? { connectionId, address: connection.address } : null);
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
  const day = dayWindow(date, timeZone);
  const week = weekWindow(date, timeZone);

  const stored = workspace.timeEntries.list();
  const projects = workspace.projects.list();
  const entriesIn = (window: TimeWindow) =>
    newestFirst(
      stored.filter((entry) => isInWindow(entry, window, nowMs)),
      timeZone,
    ).map((entry) => toTimeEntry(workspace, entry));

  return {
    date,
    weekStart: week.firstDay,
    weekEnd: week.lastDay,
    timeZone,
    dayEntries: entriesIn(day),
    weekEntries: entriesIn(week),
    running: readRunningTimer(services),
    dayTotals: computeTotals(stored, projects, day, nowMs),
    weekTotals: computeTotals(stored, projects, week, nowMs),
  };
}

const mostRecentTickets = 10;

/** The tickets that time was last added to, newest first. */
export function listRecentTickets(workspace: WorkspaceContext): RecentTicket[] {
  const recent = new Map<string, RecentTicket>();
  for (const entry of workspace.timeEntries.list().reverse()) {
    const { ticketKey, ticketSummary } = entry;
    const connectionId = connectionIdOf(workspace, entry);
    const id = `${connectionId} ${ticketKey}`;
    const known = recent.get(id);
    if (known) known.ticketSummary ??= ticketSummary;
    else if (recent.size < mostRecentTickets) {
      recent.set(id, { ticketKey, ticketSummary, connectionId });
    }
  }
  return [...recent.values()];
}

/** Checks what the user entered. Only an entry whose timer runs can stay without an end. */
function readSpent(spent: TimeSpent, mayRun: boolean): Result<ClockTime | DayTime> {
  if (spent.kind === 'day') return done({ day: spent.day, seconds: spent.seconds });
  const startedAt = new Date(spent.startedAt).toISOString();
  if (spent.endedAt === null) {
    if (!mayRun) return refused('invalid', 'Enter how long it took.');
    return done({ startedAt, endedAt: null });
  }
  const endedAt = new Date(spent.endedAt).toISOString();
  if (endedAt <= startedAt) return refused('invalid', 'End time must be after start time.');
  return done({ startedAt, endedAt });
}

/** Adds an entry once. Asking again with its ID answers with the entry as it is now. */
export function addTimeEntry(
  workspace: WorkspaceContext,
  input: {
    entryId: string;
    ticketKey: string;
    ticketSummary?: string | undefined;
    connectionId?: string | undefined;
    spent: TimeSpent;
    comment?: string | undefined;
  },
): Result<TimeEntry> {
  const existing = workspace.timeEntries.find(input.entryId);
  if (existing) return done(toTimeEntry(workspace, existing));
  if (workspace.removedTimeEntries.find(input.entryId)) {
    return refused(
      'conflict',
      'This was already logged, and then deleted. Try again to log it anew.',
    );
  }
  const site = siteOf(workspace, input.connectionId);
  if (!site.ok) return site;
  const spent = readSpent(input.spent, false);
  if (!spent.ok) return spent;
  const entry: StoredTimeEntry = {
    id: input.entryId,
    ticketKey: input.ticketKey.trim().toUpperCase(),
    ticketSummary: input.ticketSummary?.trim() || null,
    comment: input.comment?.trim() ?? '',
    site: site.value,
    ...spent.value,
  };
  workspace.timeEntries.save(entry);
  return done(toTimeEntry(workspace, entry));
}

export function changeTimeEntry(
  runningTimer: RunningTimerRepository,
  workspace: WorkspaceContext,
  entryId: string,
  patch: {
    /** Its summary and site are those of the new ticket, so they are given with it. */
    ticketKey?: string | undefined;
    ticketSummary?: string | undefined;
    connectionId?: string | undefined;
    spent?: TimeSpent | undefined;
    comment?: string | undefined;
  },
): Result<TimeEntry> {
  const existing = workspace.timeEntries.find(entryId);
  if (!existing) return refused('not_found', 'This time entry does not exist in this workspace.');
  const site = siteOf(workspace, patch.connectionId);
  if (!site.ok) return site;
  const spent = patch.spent ? readSpent(patch.spent, isRunning(existing)) : done(timeOf(existing));
  if (!spent.ok) return spent;

  const ticket =
    patch.ticketKey === undefined
      ? existing
      : {
          ticketKey: patch.ticketKey.trim().toUpperCase(),
          ticketSummary: patch.ticketSummary?.trim() || null,
          site: site.value,
        };
  const updated: StoredTimeEntry = {
    id: existing.id,
    ticketKey: ticket.ticketKey,
    ticketSummary: ticket.ticketSummary,
    comment: patch.comment?.trim() ?? existing.comment,
    site: ticket.site,
    ...spent.value,
  };
  workspace.timeEntries.save(updated);

  const pointer = runningTimer.read();
  if (pointer?.workspaceId === workspace.id && pointer.entryId === entryId && !isRunning(updated)) {
    runningTimer.clear();
  }
  return done(toTimeEntry(workspace, updated));
}

function timeOf(entry: StoredTimeEntry): ClockTime | DayTime {
  return entry.day !== undefined
    ? { day: entry.day, seconds: entry.seconds }
    : { startedAt: entry.startedAt, endedAt: entry.endedAt };
}

export function removeTimeEntry(
  runningTimer: RunningTimerRepository,
  workspace: WorkspaceContext,
  entryId: string,
): Result<{ done: true }> {
  const existing = workspace.timeEntries.find(entryId);
  if (!existing) return refused('not_found', 'This time entry does not exist in this workspace.');

  workspace.atomically(() => {
    workspace.timeEntries.remove(entryId);
    workspace.removedTimeEntries.save({ id: entryId });
  });
  const pointer = runningTimer.read();
  if (pointer && pointer.workspaceId === workspace.id && pointer.entryId === entryId) {
    runningTimer.clear();
  }
  return done({ done: true });
}
