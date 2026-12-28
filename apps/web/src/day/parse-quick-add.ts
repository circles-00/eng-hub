import type { DayNoteKind } from '@eng/contracts';

export interface ParsedQuickAdd {
  kind: DayNoteKind;
  text: string;
  ticketKey: string | null;
  person: string | null;
  followUpDate: string | null;
}

const weekdays: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const weekdayPattern = Object.keys(weekdays).join('|');

/**
 * Local, deterministic parser for Quick Add (DY-6). No AI, completely predictable.
 * Turns lines like:
 * - "waiting on Ana for API keys, friday"
 * - "blocker: staging down WEB-123"
 * - "risk: migration lock tomorrow"
 * into editable structured fields.
 */
export function parseQuickAdd(input: string, today = todayLocalIso()): ParsedQuickAdd {
  let working = input.trim().replace(/\s+/g, ' ');
  if (!working) {
    return { kind: 'blocker', text: '', ticketKey: null, person: null, followUpDate: null };
  }

  // 1. Extract explicit follow-up date (ISO date, today, tomorrow, next <weekday>, <weekday>, in N days).
  let followUpDate: string | null = null;
  const dateResult = extractDate(working, today);
  followUpDate = dateResult.date;
  working = dateResult.rest;

  // 2. Extract Jira ticket key (uppercase PROJECT-123 so normal hyphenated words don't match).
  let ticketKey: string | null = null;
  const ticketMatch = /(?:^|[\s,(])([A-Z][A-Z0-9_]{1,15}-\d{1,10})(?=$|[\s,):;.])/.exec(working);
  if (ticketMatch?.[1]) {
    ticketKey = ticketMatch[1];
    working = removeToken(working, ticketKey);
  }

  // 3. Detect kind and optional person from prefixes / natural phrasing.
  let kind: DayNoteKind = 'blocker';
  let person: string | null = null;

  const waitingPrefix = /^(?:waiting\s+(?:on|for)|wait\s+(?:on|for))\s+/i.exec(working);
  const blockedByPrefix = /^blocked\s+(?:by|on)\s+/i.exec(working);

  if (waitingPrefix) {
    kind = 'waiting_on';
    const after = working.slice(waitingPrefix[0].length);
    const parsed = parsePersonAndBody(after);
    if (parsed) {
      person = parsed.person;
      working = parsed.body || cleanText(working);
    }
  } else if (/^waiting\s*[:,-]\s*/i.test(working)) {
    kind = 'waiting_on';
    working = cleanText(working.replace(/^waiting\s*[:,-]\s*/i, ''));
  } else if (/^risk(?:\s*[:,-]\s*|\s+of\s+)/i.test(working)) {
    kind = 'risk';
    working = cleanText(working.replace(/^risk\s*[:,-]\s*/i, ''));
  } else if (blockedByPrefix) {
    kind = 'blocker';
    const after = working.slice(blockedByPrefix[0].length);
    const parsed = parsePersonAndBody(after);
    if (parsed && (after.startsWith('@') || /^[A-Z]/.test(after))) {
      person = parsed.person;
      working = parsed.body || cleanText(working);
    } else {
      working = cleanText(working);
    }
  } else if (/^(?:blocker|blocked)\s*[:,-]\s*/i.test(working)) {
    kind = 'blocker';
    working = cleanText(working.replace(/^(?:blocker|blocked)\s*[:,-]\s*/i, ''));
  }

  // 4. Fallback @mention person extraction if not already found.
  if (!person) {
    const mention = /(?:^|\s)@([A-Za-z][\w.-]{1,40})(?=$|[\s,.;:])/.exec(working);
    if (mention?.[1]) {
      person = mention[1];
      working = cleanText(removeToken(working, `@${mention[1]}`));
    }
  }

  return {
    kind,
    text: cleanText(working) || input.trim(),
    ticketKey,
    person,
    followUpDate,
  };
}

function extractDate(input: string, today: string): { date: string | null; rest: string } {
  // Prefer explicit delimiter/preposition-led dates (e.g. ", friday" or "by 2026-02-01")
  // before bare date words, and take the LAST match so a day mentioned in prose
  // ("Friday deploy freeze, friday") keeps the prose intact.
  const explicitLead = '(?:,\\s*|\\s+(?:by|on|due|until)\\s+)';
  const bareLead = '(?:\\s+|^)';
  for (const lead of [explicitLead, bareLead]) {
    const matched = matchDateWithLead(input, today, lead);
    if (matched) return matched;
  }
  return { date: null, rest: input };
}

function lastMatch(input: string, regex: RegExp): RegExpExecArray | null {
  let latest: RegExpExecArray | null = null;
  for (const match of input.matchAll(regex)) latest = match;
  return latest;
}

function matchDateWithLead(
  input: string,
  today: string,
  lead: string,
): { date: string; rest: string } | null {
  // ISO YYYY-MM-DD
  const isoMatch = lastMatch(
    input,
    new RegExp(`${lead}(\\d{4}-\\d{2}-\\d{2})(?=$|[\\s,.;])`, 'gi'),
  );
  if (isoMatch?.[1] && isValidCalendarDate(isoMatch[1])) {
    return { date: isoMatch[1], rest: spliceMatch(input, isoMatch) };
  }

  // "in N days" / "in N weeks"
  const inMatch = lastMatch(
    input,
    new RegExp(`${lead}in\\s+(\\d{1,2})\\s+(day|days|week|weeks)(?=$|[\\s,.;])`, 'gi'),
  );
  if (inMatch?.[1] && inMatch[2]) {
    const count = Number(inMatch[1]);
    const multiplier = inMatch[2].toLowerCase().startsWith('week') ? 7 : 1;
    return { date: addDays(today, count * multiplier), rest: spliceMatch(input, inMatch) };
  }

  // "next <weekday>"
  const nextWeekdayMatch = lastMatch(
    input,
    new RegExp(`${lead}next\\s+(${weekdayPattern})(?=$|[\\s,.;])`, 'gi'),
  );
  if (nextWeekdayMatch?.[1]) {
    const targetDow = weekdays[nextWeekdayMatch[1].toLowerCase()];
    if (targetDow !== undefined) {
      return { date: nextWeekDay(today, targetDow), rest: spliceMatch(input, nextWeekdayMatch) };
    }
  }

  // "today" / "tomorrow" / "tmr"
  const relMatch = lastMatch(input, new RegExp(`${lead}(today|tomorrow|tmr)(?=$|[\\s,.;])`, 'gi'));
  if (relMatch?.[1]) {
    const word = relMatch[1].toLowerCase();
    return {
      date: word === 'today' ? today : addDays(today, 1),
      rest: spliceMatch(input, relMatch),
    };
  }

  // "<weekday>" (upcoming occurrence; if same weekday as today, +7 days)
  const weekdayMatch = lastMatch(
    input,
    new RegExp(`${lead}(${weekdayPattern})(?=$|[\\s,.;])`, 'gi'),
  );
  if (weekdayMatch?.[1]) {
    const targetDow = weekdays[weekdayMatch[1].toLowerCase()];
    if (targetDow !== undefined) {
      return { date: upcomingWeekday(today, targetDow), rest: spliceMatch(input, weekdayMatch) };
    }
  }

  return null;
}

function spliceMatch(text: string, match: RegExpExecArray): string {
  const start = match.index;
  const end = start + match[0].length;
  return cleanText(`${text.slice(0, start)} ${text.slice(end)}`);
}

function removeToken(text: string, token: string): string {
  const index = text.indexOf(token);
  if (index === -1) return text;
  return cleanText(`${text.slice(0, index)} ${text.slice(index + token.length)}`);
}

function parsePersonAndBody(after: string): { person: string | null; body: string } | null {
  // Case-sensitive so a second capitalized name word ("Ana Silva") matches, but lowercase
  // prepositions ("for", "about", "to") do not get swallowed into the person name.
  const match =
    /^(@?[A-Za-z][\w.-]*(?:\s+[A-Z][a-z]+)?)(?:\s+(?:for|about|on|to|re)\s+|\s*[:,-]\s*|\s+|$)(.*)$/.exec(
      after,
    );
  if (!match) return null;
  return {
    person: cleanPerson(match[1] ?? ''),
    body: cleanText(match[2] ?? ''),
  };
}

function cleanPerson(raw: string): string | null {
  const cleaned = raw.replace(/^@/, '').trim();
  return cleaned || null;
}

function cleanText(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/^[\s,:-]+|[\s,:-]+$/g, '')
    .trim();
}

export function todayLocalIso(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

function formatDate(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(iso: string, delta: number): string {
  const date = parseDate(iso);
  date.setUTCDate(date.getUTCDate() + delta);
  return formatDate(date);
}

function isValidCalendarDate(iso: string): boolean {
  const date = parseDate(iso);
  return !Number.isNaN(date.getTime()) && formatDate(date) === iso;
}

/** Upcoming occurrence of targetDow (1..7 days ahead; never in the past). */
function upcomingWeekday(today: string, targetDow: number): string {
  const currentDow = parseDate(today).getUTCDay();
  const delta = (targetDow - currentDow + 7) % 7 || 7;
  return addDays(today, delta);
}

/** Weekday in the next Monday-Sunday calendar week after `today`. */
function nextWeekDay(today: string, targetDow: number): string {
  const currentDow = parseDate(today).getUTCDay();
  const daysSinceMonday = (currentDow + 6) % 7;
  const nextMondayDelta = 7 - daysSinceMonday;
  const offsetFromMonday = (targetDow + 6) % 7;
  return addDays(today, nextMondayDelta + offsetFromMonday);
}
