import type { TimeEntry, TimeSpent } from '@eng/contracts';
import { todayLocalIso } from './parse-quick-add';

/** Formats a live timer elapsed time with tabular numerals: `0:42` or `1:05:12`. */
export function formatElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const secs = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${minutes}:${pad(secs)}`;
}

/** Formats tracked totals cleanly: `1h 30m`, `45m`, `< 1m`, or `0m`. */
export function formatTracked(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds === 0) return '0m';
  if (seconds < 60) return `${seconds}s`;
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Formats an ISO UTC timestamp for an `<input type="datetime-local">` value in local time. */
export function toDateTimeLocal(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Converts an `<input type="datetime-local">` value back to an ISO 8601 UTC string. */
export function fromDateTimeLocal(localValue: string): string | null {
  if (!localValue) return null;
  const date = new Date(localValue);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

/**
 * The day, and the times when they are known: `Mon, Jan 5, 09:00–10:30`. Leaves out the day that
 * the place already names.
 */
export function formatSpent(spent: TimeSpent, namedDay?: string): string {
  if (spent.kind === 'day') return spent.day === namedDay ? '' : formatDay(spent.day);
  const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
  const start = new Date(spent.startedAt);
  const day = todayLocalIso(start);
  const from = `${day === namedDay ? '' : `${formatDay(day)}, `}${time.format(start)}`;
  if (!spent.endedAt) return `${from} – now`;
  const end = new Date(spent.endedAt);
  if (day === todayLocalIso(end)) return `${from}–${time.format(end)}`;
  return `${from} – ${formatDay(todayLocalIso(end))}, ${time.format(end)}`;
}

export function entryElapsedSeconds({ spent }: Pick<TimeEntry, 'spent'>, nowMs: number): number {
  if (spent.kind === 'day') return spent.seconds;
  const endMs = spent.endedAt ? Date.parse(spent.endedAt) : nowMs;
  return Math.max(0, Math.round((endMs - Date.parse(spent.startedAt)) / 1_000));
}

/** Formats a calendar date such as `2026-01-05`, with its year when that is another one. */
export function formatDay(date: string, today = todayLocalIso()): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(date.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' as const }),
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}
