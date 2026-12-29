import type { CalendarProvider, TodayCalendarEvent } from '@eng/contracts';
// The library for repetitions needs the global one.
import 'temporal-polyfill/global';
import { RRuleTemporal } from 'rrule-temporal';
import { Temporal } from 'temporal-polyfill';
import { findMeetingUrl } from './meeting-link';
import { windowsTimeZones } from './windows-time-zones';

const dayMs = 86_400_000;
const longestEventMs = 5 * 366 * dayMs;
const mostEvents = 500;
/** Far more than any calendar holds, and little enough to sort at once. */
const mostOccurrences = 50_000;
/** Of one event, taken out or added one by one: ten years of a daily one. */
const mostDates = 4_000;
/** Times that a repetition was moved from one occurrence on. */
const mostMoves = 100;
const longestWorkMs = 5_000;
const turnMs = 20;

interface RawProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

type RawEvent = Map<string, RawProperty[]>;

/** A moment, or a whole day held as midnight UTC. */
interface Moment {
  at: Temporal.ZonedDateTime;
  allDay: boolean;
}

interface Occurrence {
  event: RawEvent;
  startMs: number;
  endMs: number;
  allDay: boolean;
}

/** From one occurrence on, all later ones are another way. */
interface LaterOnes extends Pick<Occurrence, 'event' | 'allDay'> {
  fromMs: number;
  durationMs: number;
  /** How far they were moved. */
  byMs: number;
  move: (ms: number) => number;
}

/** What events of their own say about the occurrences of others. */
interface Changes {
  /** Occurrences with an event of their own, because they were moved, changed or cancelled. */
  ones: Set<string>;
  /** By the ID of the event that repeats, the last one first. */
  later: Map<string, LaterOnes[]>;
}

export interface ReadFeed {
  events: TodayCalendarEvent[];
  /** What of this feed is not in `events` although it may belong there. */
  leftOut: { unreadable: number; tooMany: number };
}

/**
 * Reads the events of an iCalendar (RFC 5545) feed that overlap a window. A feed comes from
 * outside, so the work, the events and each repetition are limited, and the hub gets its turn
 * in between.
 */
export async function readIcsFeed(options: {
  icsText: string;
  calendarId: string;
  calendarLabel: string;
  provider: CalendarProvider;
  windowStartMs: number;
  windowEndMs: number;
}): Promise<ReadFeed> {
  const { calendarId, calendarLabel, provider } = options;
  const rest = createRests();
  const lines = unfoldLines(options.icsText);
  await rest();
  const ownZone = lines.find((line) => /^X-WR-TIMEZONE:/i.test(line))?.slice(14);
  const calendarZone = findTimeZone(ownZone) ?? 'UTC';
  const rawEvents = await collectEvents(lines, rest);
  const changes = await collectChanges(rawEvents, calendarZone, rest);

  const occurrences: Occurrence[] = [];
  const leftOut = { unreadable: 0, tooMany: 0 };
  const startedAt = performance.now();
  for (const [index, event] of rawEvents.entries()) {
    await rest();
    if (occurrences.length > mostOccurrences || performance.now() - startedAt > longestWorkMs) {
      leftOut.tooMany += rawEvents.length - index;
      break;
    }
    if (isCancelled(event)) continue;
    const found = readOccurrences(event, changes, calendarZone, options);
    if (found) occurrences.push(...found);
    else leftOut.unreadable += 1;
  }

  occurrences.sort((a, b) => a.startMs - b.startMs);
  leftOut.tooMany += Math.max(0, occurrences.length - mostEvents);
  const events = occurrences
    .slice(0, mostEvents)
    .map(({ event, startMs, endMs, allDay }, index) => ({
      id: `${calendarId}:${index}`,
      calendarId,
      calendarLabel,
      provider,
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      allDay,
      ...describe(event),
    }));
  return { events, leftOut };
}

/** Lets the hub do something else whenever this has worked for a while. */
function createRests(): () => Promise<void> {
  let startedAt = performance.now();
  return async () => {
    if (performance.now() - startedAt < turnMs) return;
    await new Promise((resolve) => setImmediate(resolve));
    startedAt = performance.now();
  };
}

async function collectChanges(
  events: readonly RawEvent[],
  calendarZone: string,
  rest: () => Promise<void>,
): Promise<Changes> {
  const changes: Changes = { ones: new Set(), later: new Map() };
  for (const event of events) {
    await rest();
    const recurrence = firstProp(event, 'RECURRENCE-ID');
    const original = recurrence && readMoment(recurrence, calendarZone);
    if (!original) continue;
    const fromMs = original.at.epochMilliseconds;
    changes.ones.add(occurrenceKey(event, fromMs));
    if (recurrence.params.RANGE?.toUpperCase() !== 'THISANDFUTURE') continue;
    const startProp = firstProp(event, 'DTSTART');
    const start = startProp && readMoment(startProp, calendarZone);
    const durationMs = start && readDuration(event, start, calendarZone);
    if (!start || typeof durationMs !== 'number') continue;
    const zone = start.at.timeZoneId;
    const localTime = (at: Temporal.ZonedDateTime) => at.withTimeZone(zone).toPlainDateTime();
    const by = localTime(original.at).until(localTime(start.at));
    const uid = firstValue(event, 'UID') ?? '';
    const others = changes.later.get(uid) ?? [];
    others.push({
      ...{ event, fromMs, durationMs, allDay: start.allDay },
      byMs: start.at.epochMilliseconds - fromMs,
      move: (ms) =>
        localTime(Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone))
          .add(by)
          .toZonedDateTime(zone).epochMilliseconds,
    });
    changes.later.set(uid, others);
  }
  for (const each of changes.later.values()) each.sort((a, b) => b.fromMs - a.fromMs);
  return changes;
}

/** Null when the event can't be read. */
function readOccurrences(
  event: RawEvent,
  changes: Changes,
  calendarZone: string,
  window: { windowStartMs: number; windowEndMs: number },
): Occurrence[] | null {
  const startProp = firstProp(event, 'DTSTART');
  const start = startProp && readMoment(startProp, calendarZone);
  if (!start) return null;
  const durationMs = readDuration(event, start, calendarZone);
  if (durationMs === null) return null;
  const { allDay } = start;
  const isInWindow = ({ startMs, endMs }: Occurrence) =>
    startMs < window.windowEndMs && Math.max(endMs, startMs + 1) > window.windowStartMs;
  const occurrenceAt = (startMs: number) => ({
    ...{ event, startMs, allDay },
    endMs: startMs + durationMs,
  });
  if (event.has('RECURRENCE-ID') || !(event.has('RRULE') || event.has('RDATE'))) {
    return [occurrenceAt(start.at.epochMilliseconds)].filter(isInWindow);
  }

  const later = changes.later.get(firstValue(event, 'UID') ?? '') ?? [];
  if (later.length > mostMoves) return null;
  const furthest = later.reduce((most, { byMs }) => Math.max(most, Math.abs(byMs) + dayMs), 0);
  const longest = later.reduce((most, each) => Math.max(most, each.durationMs), durationMs);
  const repeated = repeat(event, start, calendarZone, {
    from: window.windowStartMs - longest - furthest,
    to: window.windowEndMs + furthest,
  });
  const skipped = readMoments(event, 'EXDATE', calendarZone);
  if (!repeated || !skipped) return null;
  const skippedMs = new Set(skipped.map(({ at }) => at.epochMilliseconds));
  return [...new Set(repeated)]
    .filter((ms) => !skippedMs.has(ms) && !changes.ones.has(occurrenceKey(event, ms)))
    .flatMap((ms): Occurrence[] => {
      const other = later.find(({ fromMs }) => fromMs < ms);
      if (!other) return [occurrenceAt(ms)];
      if (isCancelled(other.event)) return [];
      const startMs = other.move(ms);
      const endMs = startMs + other.durationMs;
      return [{ event: other.event, startMs, endMs, allDay: other.allDay }];
    })
    .filter(isInWindow);
}

/** The starts between two moments, by the local time of the event's own time zone. */
function repeat(
  event: RawEvent,
  { at, allDay }: Moment,
  calendarZone: string,
  between: { from: number; to: number },
): number[] | null {
  const dates = readMoments(event, 'RDATE', calendarZone);
  if (!dates) return null;
  const extra = dates.map((date) => date.at.epochMilliseconds);
  const rule = firstValue(event, 'RRULE');
  if (!rule) return [at.epochMilliseconds, ...extra];
  // Nobody meets every hour, and such a rule is only good for keeping the hub busy.
  if (/FREQ=(SECONDLY|MINUTELY|HOURLY)/i.test(rule)) return null;
  const local = at.toPlainDateTime().toString({ smallestUnit: 'second' }).replaceAll(/[-:]/g, '');
  const startLine = allDay
    ? `DTSTART;VALUE=DATE:${local.slice(0, 8)}`
    : `DTSTART;TZID=${at.timeZoneId}:${local}`;
  try {
    const recurrence = new RRuleTemporal({
      rruleString: `${startLine}\nRRULE:${allDay ? rule.replace(/(UNTIL=\d{8})T\w+/i, '$1') : rule}`,
      maxIterations: 20_000,
      maxCandidateEvaluations: 50_000,
    });
    const hits = recurrence.between(new Date(between.from), new Date(between.to), true);
    return [...hits.map((hit) => hit.epochMilliseconds), ...extra];
  } catch {
    // The library throws for a rule it can't read and for one that passes the limits.
    return null;
  }
}

/** Null when it ends before it starts, or years later. */
function readDuration(event: RawEvent, start: Moment, calendarZone: string): number | null {
  const startMs = start.at.epochMilliseconds;
  let endMs = start.allDay ? startMs + dayMs : startMs;
  const endProp = firstProp(event, 'DTEND');
  const duration = firstValue(event, 'DURATION');
  if (endProp) {
    const end = readMoment(endProp, calendarZone);
    if (!end) return null;
    if (!(start.allDay && end.at.epochMilliseconds === startMs)) endMs = end.at.epochMilliseconds;
  } else if (duration) {
    try {
      endMs = start.at.add(Temporal.Duration.from(duration.trim())).epochMilliseconds;
    } catch {
      return null;
    }
  }
  const length = endMs - startMs;
  return length < 0 || length > longestEventMs ? null : length;
}

const isCancelled = (event: RawEvent) => firstValue(event, 'STATUS')?.toUpperCase() === 'CANCELLED';

function occurrenceKey(event: RawEvent, startMs: number): string {
  return `${firstValue(event, 'UID') ?? ''} ${startMs}`;
}

function describe(event: RawEvent) {
  const text = (name: string) => unescapeText(firstValue(event, name) ?? '').trim();
  const location = text('LOCATION');
  const meetingUrl = findMeetingUrl([
    text('X-MICROSOFT-SKYPETEAMSMEETINGURL'),
    text('X-GOOGLE-CONFERENCE'),
    text('URL'),
    location,
    text('DESCRIPTION'),
  ]);
  return {
    title: text('SUMMARY').slice(0, 300) || '(No title)',
    location: location && location !== meetingUrl ? location.slice(0, 240) : null,
    meetingUrl,
    organizer: parseOrganizer(firstProp(event, 'ORGANIZER')),
    status:
      text('STATUS').toUpperCase() === 'TENTATIVE'
        ? ('tentative' as const)
        : ('confirmed' as const),
  };
}

/** Null for more than an event can have. */
function readMoments(event: RawEvent, name: string, calendarZone: string): Moment[] | null {
  const dates = (event.get(name) ?? []).flatMap((prop) =>
    prop.value.split(',').map((value) => ({ ...prop, value })),
  );
  if (dates.length > mostDates) return null;
  return dates.flatMap((date) => {
    // An RDATE may be a period, "start/end". Its start is what repeats.
    const moment = readMoment({ ...date, value: date.value.split('/')[0] ?? '' }, calendarZone);
    return moment ? [moment] : [];
  });
}

/** Null for a value or a time zone nobody knows: a wrong time is worse than none. */
function readMoment({ params, value }: RawProperty, calendarZone: string): Moment | null {
  const raw = value.trim();
  const utc = /^\d{8}T\d{6}Z$/i.test(raw);
  const zone = utc ? 'UTC' : params.TZID ? findTimeZone(params.TZID) : calendarZone;
  try {
    if (/^\d{8}$/.test(raw)) {
      return { at: Temporal.PlainDate.from(raw).toZonedDateTime('UTC'), allDay: true };
    }
    if (!zone || !/^\d{8}T\d{6}Z?$/i.test(raw)) return null;
    const at = Temporal.PlainDateTime.from(raw.replace(/z$/i, '')).toZonedDateTime(zone);
    return { at, allDay: false };
  } catch {
    return null;
  }
}

function findTimeZone(name: string | undefined): string | null {
  const cleaned = name?.trim().replace(/^\/+/, '');
  if (!cleaned) return null;
  const known = windowsTimeZones[cleaned] ?? cleaned;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: known }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

async function collectEvents(
  lines: readonly string[],
  rest: () => Promise<void>,
): Promise<RawEvent[]> {
  const events: RawEvent[] = [];
  let current: RawEvent | null = null;
  let depth = 0;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const upper = line.slice(0, 20).toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      current = new Map();
      depth = 0;
    } else if (upper === 'END:VEVENT') {
      if (current) events.push(current);
      current = null;
      await rest();
    } else if (!current) {
      // Nothing outside an event matters, such as the feed's own description of a time zone.
    } else if (upper.startsWith('BEGIN:')) {
      depth += 1;
    } else if (upper.startsWith('END:')) {
      depth -= 1;
    } else if (depth === 0) {
      const property = parsePropertyLine(line);
      if (!property) continue;
      const others = current.get(property.name);
      if (others) others.push(property);
      else current.set(property.name, [property]);
    }
  }
  return events;
}

function unfoldLines(icsText: string): string[] {
  const unfolded = icsText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '');
  return unfolded.split('\n');
}

function parsePropertyLine(line: string): RawProperty | null {
  let inQuotes = false;
  let colonIdx = -1;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ':' && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx <= 0) return null;
  const left = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const parts = splitParams(left);
  const name = (parts[0] ?? '').toUpperCase();
  if (!name) return null;
  const params: Record<string, string> = {};
  for (const param of parts.slice(1)) {
    const eq = param.indexOf('=');
    if (eq <= 0) continue;
    const key = param.slice(0, eq).toUpperCase();
    const val = param.slice(eq + 1).replace(/^"(.*)"$/, '$1');
    params[key] = val;
  }
  return { name, params, value };
}

function splitParams(header: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;
  for (const ch of header) {
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === ';' && !inQuotes) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

function firstProp(event: RawEvent, name: string): RawProperty | undefined {
  return event.get(name)?.[0];
}

function firstValue(event: RawEvent, name: string): string | undefined {
  return firstProp(event, name)?.value;
}

function unescapeText(value: string): string {
  return value
    .replace(/\\[nN]/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function parseOrganizer(prop: RawProperty | undefined): string | null {
  if (!prop) return null;
  const cn = prop.params.CN?.trim();
  if (cn) return unescapeText(cn).slice(0, 120);
  const mail = prop.value.replace(/^mailto:/i, '').trim();
  return mail ? mail.slice(0, 120) : null;
}
