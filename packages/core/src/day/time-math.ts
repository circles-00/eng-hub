import type { Project, TimeTotalGroup, TimeTotalsBucket } from '@eng/contracts';
import type { StoredTimeEntry } from '../ports/records';

const hourMs = 3_600_000;

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** Validates an IANA timezone name, falling back safely to UTC. */
export function normalizeTimeZone(timeZone?: string | undefined): string {
  if (!timeZone) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(0));
    return timeZone;
  } catch {
    return 'UTC';
  }
}

function partsInZone(utcMs: number, timeZone: string): LocalParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const map = new Map<string, number>();
  for (const part of formatter.formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') map.set(part.type, Number(part.value));
  }
  return {
    year: map.get('year') ?? 1970,
    month: map.get('month') ?? 1,
    day: map.get('day') ?? 1,
    hour: map.get('hour') ?? 0,
    minute: map.get('minute') ?? 0,
    second: map.get('second') ?? 0,
  };
}

/** Returns `YYYY-MM-DD` for an instant in the given IANA timezone. */
export function localDateString(date: Date, timeZone: string): string {
  const { year, month, day } = partsInZone(date.getTime(), timeZone);
  return formatCalendarDate(year, month, day);
}

export function formatCalendarDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseCalendarDate(date: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`Invalid date: ${date}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** Adds whole calendar days to a `YYYY-MM-DD` string using pure Gregorian date math. */
export function addCalendarDays(date: string, deltaDays: number): string {
  const { year, month, day } = parseCalendarDate(date);
  const moved = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatCalendarDate(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
}

/**
 * Exact UTC epoch millisecond when local calendar date `(year, month, day)` starts in `timeZone`.
 * Handles DST transitions accurately (including 23h spring-forward, 25h fall-back, and zones
 * whose DST transition occurs right at 00:00).
 */
export function localMidnightToUtcMs(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): number {
  const targetLocalAsUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
  let guess = targetLocalAsUtc;
  for (let pass = 0; pass < 3; pass += 1) {
    const parts = partsInZone(guess, timeZone);
    const actualLocalAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const diff = actualLocalAsUtc - targetLocalAsUtc;
    if (diff === 0) break;
    guess -= diff;
  }
  // If local 00:00 fell inside a DST spring-forward gap (e.g. America/Havana), advance to the
  // first instant whose local date is on or after target.
  const check = partsInZone(guess, timeZone);
  const checkDate = formatCalendarDate(check.year, check.month, check.day);
  const targetDate = formatCalendarDate(year, month, day);
  if (checkDate < targetDate) {
    let low = guess;
    let high = guess + 2 * hourMs;
    while (high - low > 1_000) {
      const mid = Math.floor((low + high) / 2);
      const midParts = partsInZone(mid, timeZone);
      if (formatCalendarDate(midParts.year, midParts.month, midParts.day) < targetDate) {
        low = mid;
      } else {
        high = mid;
      }
    }
    return high;
  }
  return guess;
}

/** Returns `[startMs, endMs)` in UTC milliseconds for one local calendar day in `timeZone`. */
export function dayWindowUtcMs(date: string, timeZone: string): { startMs: number; endMs: number } {
  const start = parseCalendarDate(date);
  const next = parseCalendarDate(addCalendarDays(date, 1));
  return {
    startMs: localMidnightToUtcMs(start.year, start.month, start.day, timeZone),
    endMs: localMidnightToUtcMs(next.year, next.month, next.day, timeZone),
  };
}

/**
 * Returns the Monday..Sunday local week containing `date` in `timeZone`,
 * with exact UTC millisecond window `[startMs, endMs)`.
 */
export function weekWindowUtcMs(
  date: string,
  timeZone: string,
): { weekStart: string; weekEnd: string; startMs: number; endMs: number } {
  const { year, month, day } = parseCalendarDate(date);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0 = Sun, 1 = Mon .. 6 = Sat
  const daysSinceMonday = (dow + 6) % 7;
  const weekStart = addCalendarDays(date, -daysSinceMonday);
  const weekEnd = addCalendarDays(weekStart, 6);
  const nextWeekStart = addCalendarDays(weekStart, 7);
  const start = parseCalendarDate(weekStart);
  const end = parseCalendarDate(nextWeekStart);
  return {
    weekStart,
    weekEnd,
    startMs: localMidnightToUtcMs(start.year, start.month, start.day, timeZone),
    endMs: localMidnightToUtcMs(end.year, end.month, end.day, timeZone),
  };
}

/** Exact elapsed seconds for a time entry using UTC millisecond subtraction (immune to DST skew). */
export function entryDurationSeconds(
  entry: Pick<StoredTimeEntry, 'startedAt' | 'endedAt'>,
  nowMs: number,
): number {
  const startMs = Date.parse(entry.startedAt);
  const endMs = entry.endedAt ? Date.parse(entry.endedAt) : nowMs;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;
  return Math.round((endMs - startMs) / 1_000);
}

/** Exact overlap in milliseconds between `[entryStartMs, entryEndMs)` and `[windowStartMs, windowEndMs)`. */
export function overlapMs(
  entryStartMs: number,
  entryEndMs: number,
  windowStartMs: number,
  windowEndMs: number,
): number {
  if (entryEndMs <= entryStartMs) return 0;
  const from = Math.max(entryStartMs, windowStartMs);
  const to = Math.min(entryEndMs, windowEndMs);
  return Math.max(0, to - from);
}

/** Maps a Jira ticket key (`WEB-123`) to the workspace project claiming its Jira key prefix (`WEB`). */
export function projectForTicket(ticketKey: string, projects: readonly Project[]): Project | null {
  const prefix = ticketKey.split('-')[0]?.toUpperCase() ?? '';
  if (!prefix) return null;
  return projects.find((project) => project.jiraKeys.includes(prefix)) ?? null;
}

/**
 * Totals tracked time overlapping `[windowStartMs, windowEndMs)`, grouped by ticket and by project.
 * Entries crossing midnight or DST boundaries are sliced accurately in UTC milliseconds.
 */
export function computeTotals(
  entries: readonly StoredTimeEntry[],
  projects: readonly Project[],
  windowStartMs: number,
  windowEndMs: number,
  nowMs: number,
): TimeTotalsBucket {
  const ticketMs = new Map<string, { label: string; ms: number }>();
  const projectMs = new Map<string, { label: string; ms: number }>();
  let totalMs = 0;

  for (const entry of entries) {
    const startMs = Date.parse(entry.startedAt);
    const endMs = entry.endedAt ? Date.parse(entry.endedAt) : nowMs;
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    const ms = overlapMs(startMs, endMs, windowStartMs, windowEndMs);
    if (ms <= 0) continue;

    totalMs += ms;

    const existingTicket = ticketMs.get(entry.ticketKey);
    const ticketLabel = entry.ticketSummary
      ? `${entry.ticketKey} — ${entry.ticketSummary}`
      : entry.ticketKey;
    if (existingTicket) {
      existingTicket.ms += ms;
      if (entry.ticketSummary && existingTicket.label === entry.ticketKey) {
        existingTicket.label = ticketLabel;
      }
    } else {
      ticketMs.set(entry.ticketKey, { label: ticketLabel, ms });
    }

    const project = projectForTicket(entry.ticketKey, projects);
    const projectKey = project ? project.id : 'unassigned';
    const projectLabel = project ? project.repository : 'Unassigned Jira projects';
    const existingProject = projectMs.get(projectKey);
    if (existingProject) {
      existingProject.ms += ms;
    } else {
      projectMs.set(projectKey, { label: projectLabel, ms });
    }
  }

  const toGroups = (map: Map<string, { label: string; ms: number }>): TimeTotalGroup[] =>
    [...map.entries()]
      .map(([key, { label, ms }]) => ({ key, label, seconds: Math.round(ms / 1_000) }))
      .filter((group) => group.seconds > 0)
      .sort((a, b) => b.seconds - a.seconds || a.key.localeCompare(b.key));

  return {
    byTicket: toGroups(ticketMs),
    byProject: toGroups(projectMs),
    totalSeconds: Math.round(totalMs / 1_000),
  };
}

/** Human-readable duration for audit subjects and notices (e.g. `1h 30m`, `12m`, `45s`). */
export function formatDurationWords(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const rest = seconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return `${minutes}m`;
  return `${rest}s`;
}
