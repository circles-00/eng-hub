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

export function formatTimeRange(startedAt: string, endedAt: string | null): string {
  const fmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
  const dayFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const start = new Date(startedAt);
  if (!endedAt) return `${dayFmt.format(start)}, ${fmt.format(start)} – running`;
  const end = new Date(endedAt);
  const sameDay =
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate();
  return sameDay
    ? `${dayFmt.format(start)}, ${fmt.format(start)}–${fmt.format(end)}`
    : `${dayFmt.format(start)} ${fmt.format(start)} – ${dayFmt.format(end)} ${fmt.format(end)}`;
}

export function entryElapsedSeconds(
  entry: { startedAt: string; endedAt: string | null },
  nowMs: number,
): number {
  const startMs = Date.parse(entry.startedAt);
  const endMs = entry.endedAt ? Date.parse(entry.endedAt) : nowMs;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return 0;
  return Math.round((endMs - startMs) / 1_000);
}

/** Formats a calendar date such as `2026-01-05`. */
export function formatDay(date: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}
