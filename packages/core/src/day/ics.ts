import type { CalendarProvider, TodayCalendarEvent } from '@eng/contracts';

/**
 * Windows timezone names frequently emitted by Outlook / Exchange ICS feeds mapped to IANA zones.
 */
const windowsTimeZones: Readonly<Record<string, string>> = {
  UTC: 'UTC',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'Romance Standard Time': 'Europe/Paris',
  'GTB Standard Time': 'Europe/Athens',
  'FLE Standard Time': 'Europe/Helsinki',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Israel Standard Time': 'Asia/Jerusalem',
  'Arabian Standard Time': 'Asia/Dubai',
  'India Standard Time': 'Asia/Kolkata',
  'Singapore Standard Time': 'Asia/Singapore',
  'China Standard Time': 'Asia/Shanghai',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'New Zealand Standard Time': 'Pacific/Auckland',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Atlantic Standard Time': 'America/Halifax',
  'SA Eastern Standard Time': 'America/Sao_Paulo',
};

const meetingUrlPattern =
  /https:\/\/(?:teams\.microsoft\.com\/l\/meetup-join\/[^\s<>"')]+|(?:[\w-]+\.)?zoom\.us\/[jw]\/[^\s<>"')]+|meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}[^\s<>"')]*|(?:[\w-]+\.)?webex\.com\/[^\s<>"')]+)/i;

export interface ParsedIcsEvent extends TodayCalendarEvent {
  uid: string;
}

interface RawProperty {
  name: string;
  params: Record<string, string>;
  value: string;
}

interface RawVEvent {
  props: Map<string, RawProperty[]>;
}

/**
 * Parses an RFC 5545 iCalendar (.ics) document and expands single and recurring events overlapping
 * `[windowStartMs, windowEndMs]`.
 */
export function parseIcsEvents(options: {
  icsText: string;
  calendarId: string;
  calendarLabel: string;
  provider: CalendarProvider;
  windowStartMs: number;
  windowEndMs: number;
}): ParsedIcsEvent[] {
  const { icsText, calendarId, calendarLabel, provider, windowStartMs, windowEndMs } = options;
  const lines = unfoldLines(icsText);
  const vevents = collectVEvents(lines);

  const overrides = new Set<string>();
  const results: ParsedIcsEvent[] = [];

  // First collect recurrence-id overrides so master RRULE expansion skips overridden instances.
  for (const vevent of vevents) {
    const uid = firstValue(vevent, 'UID');
    const recurrenceProp = firstProp(vevent, 'RECURRENCE-ID');
    if (uid && recurrenceProp) {
      const parsed = parseDateTime(recurrenceProp);
      if (parsed) overrides.add(`${uid}::${dayOrIsoKey(parsed.ms, parsed.allDay)}`);
    }
  }

  for (let idx = 0; idx < vevents.length; idx += 1) {
    const vevent = vevents[idx];
    if (!vevent) continue;
    const statusRaw = (firstValue(vevent, 'STATUS') ?? 'CONFIRMED').toUpperCase();
    if (statusRaw === 'CANCELLED') continue;
    const status: 'confirmed' | 'tentative' = statusRaw === 'TENTATIVE' ? 'tentative' : 'confirmed';

    const dtStartProp = firstProp(vevent, 'DTSTART');
    if (!dtStartProp) continue;
    const startParsed = parseDateTime(dtStartProp);
    if (!startParsed) continue;

    const dtEndProp = firstProp(vevent, 'DTEND');
    const endParsed = dtEndProp ? parseDateTime(dtEndProp) : null;
    const durationProp = firstValue(vevent, 'DURATION');
    const defaultDurationMs = startParsed.allDay ? 86_400_000 : 3_600_000;
    const durationMs =
      endParsed && endParsed.ms > startParsed.ms
        ? endParsed.ms - startParsed.ms
        : durationProp
          ? parseDurationMs(durationProp, defaultDurationMs)
          : defaultDurationMs;

    const uid = firstValue(vevent, 'UID') ?? `event-${idx}`;
    const title = unescapeText(firstValue(vevent, 'SUMMARY') ?? '').trim() || '(No title)';
    const locationRaw = unescapeText(firstValue(vevent, 'LOCATION') ?? '').trim();
    const descriptionRaw = unescapeText(firstValue(vevent, 'DESCRIPTION') ?? '').trim();
    const teamsUrl = unescapeText(
      firstValue(vevent, 'X-MICROSOFT-SKYPETEAMSMEETINGURL') ??
        firstValue(vevent, 'X-GOOGLE-CONFERENCE') ??
        firstValue(vevent, 'URL') ??
        '',
    ).trim();
    const meetingUrl = extractMeetingUrl(teamsUrl, locationRaw, descriptionRaw);
    const location = locationRaw && locationRaw !== meetingUrl ? locationRaw.slice(0, 240) : null;
    const organizer = parseOrganizer(firstProp(vevent, 'ORGANIZER'));

    const exdates = new Set<string>();
    for (const exProp of vevent.props.get('EXDATE') ?? []) {
      for (const part of exProp.value.split(',')) {
        const parsed = parseDateTime({ ...exProp, value: part.trim() });
        if (parsed) exdates.add(dayOrIsoKey(parsed.ms, startParsed.allDay));
      }
    }

    const rruleRaw = firstValue(vevent, 'RRULE');
    const recurrenceProp = firstProp(vevent, 'RECURRENCE-ID');
    const occurrences =
      rruleRaw && !recurrenceProp
        ? expandRRule(startParsed.ms, durationMs, startParsed.allDay, rruleRaw, {
            windowStartMs,
            windowEndMs,
            exdates,
            uid,
            overrides,
          })
        : [startParsed.ms];

    for (const occStartMs of occurrences) {
      const occEndMs = occStartMs + durationMs;
      if (occEndMs <= windowStartMs || occStartMs >= windowEndMs) continue;
      if (!rruleRaw && exdates.has(dayOrIsoKey(occStartMs, startParsed.allDay))) continue;
      const instanceKey = `${calendarId}:${uid}:${occStartMs}`;
      results.push({
        id: instanceKey,
        uid,
        calendarId,
        calendarLabel,
        provider,
        title: title.slice(0, 300),
        startAt: new Date(occStartMs).toISOString(),
        endAt: new Date(occEndMs).toISOString(),
        allDay: startParsed.allDay,
        location,
        meetingUrl,
        organizer,
        status,
      });
    }
  }

  results.sort((a, b) => {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return a.startAt.localeCompare(b.startAt);
  });

  return results;
}

function unfoldLines(icsText: string): string[] {
  const unfolded = icsText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n[ \t]/g, '');
  return unfolded.split('\n');
}

function collectVEvents(lines: string[]): RawVEvent[] {
  const events: RawVEvent[] = [];
  let current: Map<string, RawProperty[]> | null = null;
  let nestedDepth = 0;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line) continue;
    const upper = line.toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      current = new Map();
      nestedDepth = 0;
      continue;
    }
    if (upper === 'END:VEVENT') {
      if (current) events.push({ props: current });
      current = null;
      continue;
    }
    if (!current) continue;
    if (upper.startsWith('BEGIN:')) {
      nestedDepth += 1;
      continue;
    }
    if (upper.startsWith('END:')) {
      nestedDepth = Math.max(0, nestedDepth - 1);
      continue;
    }
    if (nestedDepth > 0) continue;

    const parsed = parsePropertyLine(line);
    if (!parsed) continue;
    const existing = current.get(parsed.name) ?? [];
    existing.push(parsed);
    current.set(parsed.name, existing);
  }
  return events;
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

function firstProp(vevent: RawVEvent, name: string): RawProperty | undefined {
  return vevent.props.get(name)?.[0];
}

function firstValue(vevent: RawVEvent, name: string): string | undefined {
  return firstProp(vevent, name)?.value;
}

function unescapeText(value: string): string {
  return value
    .replace(/\\[nN]/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function parseDateTime(prop: RawProperty): { ms: number; allDay: boolean } | null {
  const raw = prop.value.trim();
  const isDateOnly = prop.params.VALUE?.toUpperCase() === 'DATE' || /^\d{8}$/.test(raw);
  if (isDateOnly) {
    const match = /^(\d{4})(\d{2})(\d{2})/.exec(raw);
    if (!match) return null;
    const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0);
    return Number.isNaN(ms) ? null : { ms, allDay: true };
  }
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i.exec(raw);
  if (!match) {
    const fallback = Date.parse(raw);
    return Number.isNaN(fallback) ? null : { ms: fallback, allDay: false };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const isUtc = Boolean(match[7]);
  if (isUtc) {
    return { ms: Date.UTC(year, month - 1, day, hour, minute, second), allDay: false };
  }
  const tzid = resolveIanaTimeZone(prop.params.TZID);
  if (tzid) {
    return {
      ms: zonedWallTimeToUtcMs(year, month, day, hour, minute, second, tzid),
      allDay: false,
    };
  }
  return { ms: Date.UTC(year, month - 1, day, hour, minute, second), allDay: false };
}

function resolveIanaTimeZone(tzid: string | undefined): string | null {
  if (!tzid) return null;
  const cleaned = tzid.trim().replace(/^\/+/, '');
  const mapped = windowsTimeZones[cleaned] ?? cleaned;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: mapped });
    return mapped;
  } catch {
    return null;
  }
}

function zonedWallTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): number {
  const targetUtcLike = Date.UTC(year, month - 1, day, hour, minute, second);
  let guess = targetUtcLike;
  for (let pass = 0; pass < 2; pass += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(guess));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const asUtc = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second'),
    );
    guess += targetUtcLike - asUtc;
  }
  return guess;
}

function parseDurationMs(raw: string, fallbackMs: number): number {
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
    raw.trim(),
  );
  if (!match) return fallbackMs;
  const sign = match[1] === '-' ? -1 : 1;
  const weeks = Number(match[2] ?? 0);
  const days = Number(match[3] ?? 0);
  const hours = Number(match[4] ?? 0);
  const minutes = Number(match[5] ?? 0);
  const seconds = Number(match[6] ?? 0);
  const total = (((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60_000 + seconds * 1_000;
  return total > 0 && sign > 0 ? total : fallbackMs;
}

function extractMeetingUrl(...candidates: string[]): string | null {
  for (const text of candidates) {
    if (!text) continue;
    if (/^https:\/\//i.test(text) && !/\s/.test(text) && meetingUrlPattern.test(text)) {
      return text;
    }
    const found = meetingUrlPattern.exec(text);
    if (found?.[0]) return found[0];
  }
  return null;
}

function parseOrganizer(prop: RawProperty | undefined): string | null {
  if (!prop) return null;
  const cn = prop.params.CN?.trim();
  if (cn) return unescapeText(cn).slice(0, 120);
  const mail = prop.value.replace(/^mailto:/i, '').trim();
  return mail ? mail.slice(0, 120) : null;
}

function dayOrIsoKey(ms: number, allDay: boolean): string {
  const iso = new Date(ms).toISOString();
  return allDay ? iso.slice(0, 10) : iso;
}

const weekdayMap: Readonly<Record<string, number>> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

function expandRRule(
  startMs: number,
  durationMs: number,
  allDay: boolean,
  rruleRaw: string,
  options: {
    windowStartMs: number;
    windowEndMs: number;
    exdates: Set<string>;
    uid: string;
    overrides: Set<string>;
  },
): number[] {
  const rules: Record<string, string> = {};
  for (const part of rruleRaw.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) rules[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1).toUpperCase();
  }
  const freq = rules.FREQ;
  if (!freq) return [startMs];
  const interval = Math.max(1, Number(rules.INTERVAL ?? 1) || 1);
  const maxCount = rules.COUNT ? Math.min(2_000, Math.max(1, Number(rules.COUNT))) : 2_000;
  const untilParsed = rules.UNTIL
    ? parseDateTime({ name: 'UNTIL', params: {}, value: rules.UNTIL })
    : null;
  const untilMs = untilParsed
    ? untilParsed.allDay
      ? untilParsed.ms + 86_399_999
      : untilParsed.ms
    : options.windowEndMs;

  const byDays = rules.BYDAY
    ? rules.BYDAY.split(',')
        .map((token) => weekdayMap[token.slice(-2)])
        .filter((day): day is number => day !== undefined)
    : null;

  const hits: number[] = [];
  let generated = 0;
  const baseDate = new Date(startMs);
  const timeOfDayMs =
    ((baseDate.getUTCHours() * 60 + baseDate.getUTCMinutes()) * 60 + baseDate.getUTCSeconds()) *
    1_000;

  if (freq === 'WEEKLY' && byDays && byDays.length > 0) {
    // Step week by week from the week containing startMs.
    const startDayMidnight = Date.UTC(
      baseDate.getUTCFullYear(),
      baseDate.getUTCMonth(),
      baseDate.getUTCDate(),
    );
    const startDow = baseDate.getUTCDay();
    const sundayMs = startDayMidnight - startDow * 86_400_000;
    const sortedDays = [...new Set(byDays)].sort((a, b) => a - b);

    for (let weekIdx = 0; weekIdx < 600 && generated < maxCount; weekIdx += 1) {
      const weekBase = sundayMs + weekIdx * interval * 7 * 86_400_000;
      if (weekBase > untilMs && weekBase > options.windowEndMs) break;
      for (const dow of sortedDays) {
        const candidate = weekBase + dow * 86_400_000 + timeOfDayMs;
        if (candidate < startMs) continue;
        if (candidate > untilMs) return hits;
        generated += 1;
        if (generated > maxCount) return hits;
        if (candidate >= options.windowEndMs) continue;
        if (candidate + durationMs > options.windowStartMs) {
          const key = dayOrIsoKey(candidate, allDay);
          if (!options.exdates.has(key) && !options.overrides.has(`${options.uid}::${key}`)) {
            hits.push(candidate);
          }
        }
      }
    }
    return hits;
  }

  for (let stepIdx = 0; stepIdx < 1_500 && generated < maxCount; stepIdx += 1) {
    let candidate: number;
    if (freq === 'DAILY') {
      candidate = startMs + stepIdx * interval * 86_400_000;
    } else if (freq === 'WEEKLY') {
      candidate = startMs + stepIdx * interval * 7 * 86_400_000;
    } else if (freq === 'MONTHLY') {
      const d = new Date(startMs);
      d.setUTCMonth(d.getUTCMonth() + stepIdx * interval);
      candidate = d.getTime();
    } else if (freq === 'YEARLY') {
      const d = new Date(startMs);
      d.setUTCFullYear(d.getUTCFullYear() + stepIdx * interval);
      candidate = d.getTime();
    } else {
      return [startMs];
    }

    if (candidate > untilMs) break;
    generated += 1;
    if (candidate >= options.windowEndMs) break;
    if (candidate + durationMs > options.windowStartMs) {
      const key = dayOrIsoKey(candidate, allDay);
      if (!options.exdates.has(key) && !options.overrides.has(`${options.uid}::${key}`)) {
        hits.push(candidate);
      }
    }
  }

  return hits;
}
