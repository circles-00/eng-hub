import type { TodayCalendarEvent } from '@eng/contracts';

export type CalendarView = 'day' | 'week' | 'month';

export interface PositionedEvent {
  event: TodayCalendarEvent;
  startMin: number;
  endMin: number;
  column: number;
  totalColumns: number;
}

const minutesPerDay = 24 * 60;

export function parseIsoDate(iso: string): { year: number; month: number; day: number } {
  const [y = 1970, m = 1, d = 1] = iso.split('-').map(Number);
  return { year: y, month: m, day: d };
}

export function toIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function addDays(iso: string, delta: number): string {
  const { year, month, day } = parseIsoDate(iso);
  const moved = new Date(Date.UTC(year, month - 1, day + delta));
  return toIsoDate(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
}

export function addMonths(iso: string, delta: number): string {
  const { year, month, day } = parseIsoDate(iso);
  const target = new Date(Date.UTC(year, month - 1 + delta, 1));
  const maxDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return toIsoDate(target.getUTCFullYear(), target.getUTCMonth() + 1, Math.min(day, maxDay));
}

export function todayIso(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '1');
  return toIsoDate(get('year'), get('month'), get('day'));
}

export function nowMinutesInZone(timeZone: string, nowMs: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(nowMs));
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

/** Monday of the ISO week containing `iso`. */
export function startOfWeek(iso: string): string {
  const { year, month, day } = parseIsoDate(iso);
  const dow = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7; // 0 = Mon
  return addDays(iso, -dow);
}

export function weekDates(anchor: string): string[] {
  const monday = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export function monthGridDates(anchor: string): string[] {
  const { year, month } = parseIsoDate(anchor);
  const first = toIsoDate(year, month, 1);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = toIsoDate(year, month, lastDay);
  const start = startOfWeek(first);
  const endMonday = startOfWeek(last);
  const end = addDays(endMonday, 6);
  const dates: string[] = [];
  for (let current = start; current <= end; current = addDays(current, 1)) {
    dates.push(current);
  }
  return dates;
}

export function visibleRange(view: CalendarView, anchor: string): { from: string; to: string } {
  if (view === 'day') {
    const days = weekDates(anchor);
    return { from: days[0] ?? anchor, to: days[6] ?? anchor };
  }
  if (view === 'week') {
    const days = weekDates(anchor);
    return { from: days[0] ?? anchor, to: days[6] ?? anchor };
  }
  const grid = monthGridDates(anchor);
  return { from: grid[0] ?? anchor, to: grid[grid.length - 1] ?? anchor };
}

export function stepAnchor(view: CalendarView, anchor: string, direction: -1 | 1): string {
  if (view === 'day') return addDays(anchor, direction);
  if (view === 'week') return addDays(anchor, direction * 7);
  return addMonths(anchor, direction);
}

function localDateAndMinutes(
  isoTimestamp: string,
  timeZone: string,
): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(isoTimestamp));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const hour = get('hour') === 24 ? 0 : get('hour');
  return {
    date: toIsoDate(get('year'), get('month'), get('day')),
    minutes: hour * 60 + get('minute'),
  };
}

/** Whether an event falls on a given local `YYYY-MM-DD` date. */
export function eventOccursOnDay(
  event: TodayCalendarEvent,
  day: string,
  timeZone: string,
): boolean {
  if (event.allDay) {
    return event.startAt.slice(0, 10) <= day && event.endAt.slice(0, 10) > day;
  }
  const start = localDateAndMinutes(event.startAt, timeZone);
  const endMs = Math.max(Date.parse(event.endAt), Date.parse(event.startAt) + 1);
  // Subtract 1ms so an event ending exactly at 00:00 doesn't spill into the next day.
  const end = localDateAndMinutes(new Date(endMs - 1).toISOString(), timeZone);
  return start.date <= day && end.date >= day;
}

/** Computes [startMin, endMin] in [0, 1440] for a timed event on a given local day. */
export function timedSpanOnDay(
  event: TodayCalendarEvent,
  day: string,
  timeZone: string,
): { startMin: number; endMin: number } | null {
  if (event.allDay || !eventOccursOnDay(event, day, timeZone)) return null;
  const start = localDateAndMinutes(event.startAt, timeZone);
  const endMs = Math.max(Date.parse(event.endAt), Date.parse(event.startAt) + 15 * 60_000);
  const end = localDateAndMinutes(new Date(endMs).toISOString(), timeZone);

  const startMin = start.date < day ? 0 : start.minutes;
  let endMin = end.date > day ? minutesPerDay : end.minutes;
  if (end.date > day && end.minutes === 0) {
    endMin = minutesPerDay;
  }
  if (endMin <= startMin) {
    endMin = Math.min(minutesPerDay, startMin + 30);
  }
  return { startMin, endMin };
}

/**
 * Lays out overlapping timed events in side-by-side columns within a single day.
 * Events are grouped into connected overlap clusters so non-overlapping events use full width.
 */
export function layoutDayEvents(
  events: readonly TodayCalendarEvent[],
  day: string,
  timeZone: string,
): PositionedEvent[] {
  const spans = events
    .flatMap((event) => {
      const span = timedSpanOnDay(event, day, timeZone);
      return span ? [{ event, ...span }] : [];
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  const result: PositionedEvent[] = [];
  let cluster: Array<{ event: TodayCalendarEvent; startMin: number; endMin: number; col: number }> =
    [];
  let clusterEnd = -1;
  let colEnds: number[] = [];

  const flushCluster = () => {
    const totalColumns = Math.max(1, colEnds.length);
    for (const item of cluster) {
      result.push({
        event: item.event,
        startMin: item.startMin,
        endMin: item.endMin,
        column: item.col,
        totalColumns,
      });
    }
    cluster = [];
    colEnds = [];
    clusterEnd = -1;
  };

  for (const item of spans) {
    if (cluster.length > 0 && item.startMin >= clusterEnd) {
      flushCluster();
    }
    let col = colEnds.findIndex((end) => end <= item.startMin);
    if (col === -1) {
      col = colEnds.length;
      colEnds.push(item.endMin);
    } else {
      colEnds[col] = item.endMin;
    }
    cluster.push({ ...item, col });
    clusterEnd = Math.max(clusterEnd, item.endMin);
  }
  if (cluster.length > 0) flushCluster();

  return result;
}

export function formatClock(isoTimestamp: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(isoTimestamp));
}

export function formatRangeTitle(view: CalendarView, anchor: string): string {
  if (view === 'day') {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(`${anchor}T00:00:00Z`));
  }
  if (view === 'month') {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC',
      month: 'long',
      year: 'numeric',
    }).format(new Date(`${anchor}T00:00:00Z`));
  }
  const days = weekDates(anchor);
  const first = days[0] ?? anchor;
  const last = days[6] ?? anchor;
  const startParts = parseIsoDate(first);
  const endParts = parseIsoDate(last);
  const firstFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    ...(startParts.month !== endParts.month ? { month: 'short' } : {}),
    ...(startParts.year !== endParts.year ? { year: 'numeric' } : {}),
  }).format(new Date(`${first}T00:00:00Z`));
  const lastFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${last}T00:00:00Z`));
  return `${firstFmt} – ${lastFmt}`;
}

export function formatShortWeekday(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
  }).format(new Date(`${iso}T00:00:00Z`));
}

export function formatDayHeading(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${iso}T00:00:00Z`));
}

export function formatEventTimeRange(event: TodayCalendarEvent, timeZone: string): string {
  if (event.allDay) return 'All day';
  return `${formatClock(event.startAt, timeZone)}–${formatClock(event.endAt, timeZone)}`;
}

export function formatEventDuration(event: TodayCalendarEvent): string {
  if (event.allDay) {
    const startMs = Date.parse(event.startAt);
    const endMs = Date.parse(event.endAt);
    const days = Math.max(1, Math.round((endMs - startMs) / 86_400_000));
    return days === 1 ? 'All day' : `${days} days`;
  }
  const minutes = Math.max(
    0,
    Math.round((Date.parse(event.endAt) - Date.parse(event.startAt)) / 60_000),
  );
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem === 0 ? `${hours}h` : `${hours}h ${rem}m`;
}
