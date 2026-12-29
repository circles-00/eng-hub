import type {
  CalendarConnection,
  CalendarEventsResponse,
  CalendarProvider,
  CalendarRefreshMinutes,
  TodayCalendarEvent,
  TodaySchedule,
} from '@eng/contracts';
import { newId } from '../new-id';
import type { CalendarFeeds } from '../ports/calendar-feeds';
import type { Clock } from '../ports/clock';
import type { StoredCalendar } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { type ReadFeed, readIcsFeed } from './ics';
import { addCalendarDays, dayWindow, localDateString, normalizeTimeZone } from './time-math';

const secretPrefix = 'calendar:';
const lookBackMs = 30 * 24 * 3_600_000;
/** Covers the current month, recent weeks, and upcoming weeks for the Calendar view. */
const lookAheadMs = 60 * 24 * 3_600_000;
const mostEventsToday = 100;

interface StoredCalendarSecret {
  url: string;
  password?: string | undefined;
}

export interface CalendarServices {
  clock: Clock;
  calendarFeeds: CalendarFeeds;
}

export function listCalendars(workspace: WorkspaceContext): CalendarConnection[] {
  return workspace.calendars.list().map(toPublicCalendar);
}

export async function addCalendar(
  workspace: WorkspaceContext,
  services: CalendarServices,
  input: {
    provider: CalendarProvider;
    label: string;
    url: string;
    username?: string | undefined;
    password?: string | undefined;
    refreshMinutes?: CalendarRefreshMinutes | undefined;
  },
): Promise<Result<CalendarConnection>> {
  const normalized = normalizeCalendarUrl(services, input.url);
  if (!normalized.ok) return normalized;

  const id = newId();
  const stored: StoredCalendar = {
    id,
    provider: input.provider,
    label: input.label.trim(),
    host: normalized.value.host,
    enabled: true,
    refreshMinutes: input.refreshMinutes ?? 30,
    username: input.username?.trim() || null,
    lastSync: null,
  };
  const secret: StoredCalendarSecret = {
    url: normalized.value.url,
    ...(input.password ? { password: input.password } : {}),
  };

  workspace.atomically(() => {
    workspace.calendars.save(stored);
    workspace.secrets.save(`${secretPrefix}${id}`, JSON.stringify(secret));
    workspace.audit.record('calendar_added', `${stored.label} (${stored.host})`);
  });

  await syncOneCalendar(workspace, services, stored);
  const updated = workspace.calendars.find(id) ?? stored;
  return done(toPublicCalendar(updated));
}

export async function updateCalendar(
  workspace: WorkspaceContext,
  services: CalendarServices,
  calendarId: string,
  patch: {
    label?: string | undefined;
    enabled?: boolean | undefined;
    refreshMinutes?: CalendarRefreshMinutes | undefined;
    url?: string | undefined;
    username?: string | undefined;
    password?: string | undefined;
  },
): Promise<Result<CalendarConnection>> {
  const existing = workspace.calendars.find(calendarId);
  if (!existing) return refused('not_found', 'This calendar is not in this workspace.');

  let nextHost = existing.host;
  let nextSecret: StoredCalendarSecret | undefined;

  if (patch.url !== undefined || patch.password !== undefined) {
    const currentSecret = readCalendarSecret(workspace, calendarId);
    const urlToUse = patch.url ?? currentSecret?.url;
    if (!urlToUse) {
      return refused('invalid', 'Paste the calendar feed address again to update credentials.');
    }
    const normalized = normalizeCalendarUrl(services, urlToUse);
    if (!normalized.ok) return normalized;
    nextHost = normalized.value.host;
    nextSecret = {
      url: normalized.value.url,
      password:
        patch.password !== undefined ? patch.password || undefined : currentSecret?.password,
    };
  }

  const next: StoredCalendar = {
    ...existing,
    label: patch.label !== undefined ? patch.label.trim() : existing.label,
    host: nextHost,
    enabled: patch.enabled ?? existing.enabled,
    refreshMinutes: patch.refreshMinutes ?? existing.refreshMinutes,
    username: patch.username !== undefined ? patch.username.trim() || null : existing.username,
  };

  workspace.atomically(() => {
    workspace.calendars.save(next);
    if (nextSecret) {
      workspace.secrets.save(`${secretPrefix}${calendarId}`, JSON.stringify(nextSecret));
    }
    if (!next.enabled) {
      clearEventsForCalendar(workspace, calendarId);
    }
    workspace.audit.record('calendar_changed', `${next.label} (${next.host})`);
  });

  if (
    next.enabled &&
    (patch.url !== undefined || patch.enabled === true || patch.password !== undefined)
  ) {
    await syncOneCalendar(workspace, services, next);
  }

  return done(toPublicCalendar(workspace.calendars.find(calendarId) ?? next));
}

export function removeCalendar(
  workspace: WorkspaceContext,
  calendarId: string,
): Result<{ done: true }> {
  const existing = workspace.calendars.find(calendarId);
  if (!existing) return refused('not_found', 'This calendar is not in this workspace.');

  workspace.atomically(() => {
    workspace.calendars.remove(calendarId);
    workspace.secrets.remove(`${secretPrefix}${calendarId}`);
    clearEventsForCalendar(workspace, calendarId);
    workspace.audit.record('calendar_removed', `${existing.label} (${existing.host})`);
  });

  return done({ done: true });
}

export async function syncCalendars(
  workspace: WorkspaceContext,
  services: CalendarServices,
  calendarId?: string,
): Promise<Result<{ calendars: CalendarConnection[] }>> {
  if (calendarId) {
    const one = workspace.calendars.find(calendarId);
    if (!one) return refused('not_found', 'This calendar is not in this workspace.');
    await syncOneCalendar(workspace, services, one, true);
    return done({ calendars: listCalendars(workspace) });
  }

  const all = workspace.calendars.list().filter((cal) => cal.enabled);
  await Promise.all(all.map((cal) => syncOneCalendar(workspace, services, cal, true)));
  return done({ calendars: listCalendars(workspace) });
}

/** Syncs any enabled calendars whose `refreshMinutes` interval has elapsed. */
export async function syncDueCalendars(
  workspace: WorkspaceContext,
  services: CalendarServices,
): Promise<void> {
  const nowMs = services.clock.now().getTime();
  const due = workspace.calendars.list().filter((cal) => {
    if (!cal.enabled) return false;
    if (!cal.lastSync) return true;
    const ageMs = nowMs - Date.parse(cal.lastSync.at);
    return ageMs >= cal.refreshMinutes * 60_000;
  });
  if (due.length === 0) return;
  await Promise.all(due.map((cal) => syncOneCalendar(workspace, services, cal, false)));
}

export function readTodaySchedule(
  workspace: WorkspaceContext,
  today: { date: string; startMs: number; endMs: number },
): TodaySchedule {
  const calendars = workspace.calendars.list().filter((calendar) => calendar.enabled);
  const enabledIds = new Set(calendars.map((calendar) => calendar.id));
  const syncTimes = calendars.flatMap(({ lastSync }) => (lastSync ? [lastSync.at] : [])).sort();
  const problems = calendars.flatMap(({ label, lastSync }) => {
    const message = lastSync?.problem ?? lastSync?.notice;
    return message ? [`${label}: ${message}`] : [];
  });
  const events = workspace.calendarEvents
    .list()
    .filter((event) => enabledIds.has(event.calendarId) && isToday(event, today))
    .sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.startAt.localeCompare(b.startAt);
    });
  if (events.length > mostEventsToday) {
    problems.push(`Only the first ${mostEventsToday} of ${events.length} events today are shown.`);
  }
  return {
    calendarsCount: calendars.length,
    lastSyncedAt: syncTimes.at(-1) ?? null,
    syncProblem: problems.join(' ') || null,
    events: events.slice(0, mostEventsToday),
  };
}

/** A whole-day event belongs to its dates, in whatever time zone the user is. */
function isToday(
  event: TodayCalendarEvent,
  { date, startMs, endMs }: { date: string; startMs: number; endMs: number },
): boolean {
  if (event.allDay) return event.startAt.slice(0, 10) <= date && event.endAt.slice(0, 10) > date;
  const start = Date.parse(event.startAt);
  return start < endMs && Math.max(Date.parse(event.endAt), start + 1) > startMs;
}

export function readCalendarEvents(
  workspace: WorkspaceContext,
  clock: Clock,
  query: { from?: string | undefined; to?: string | undefined; tz?: string | undefined },
): CalendarEventsResponse {
  const timeZone = normalizeTimeZone(query.tz);
  const todayDate = localDateString(clock.now(), timeZone);
  const from = query.from ?? addCalendarDays(todayDate, -7);
  const rawTo = query.to ?? addCalendarDays(todayDate, 14);
  const to = rawTo.localeCompare(from) < 0 ? from : rawTo;
  const startMs = dayWindow(from, timeZone).startMs;
  const endMs = dayWindow(to, timeZone).endMs;

  const allCalendars = workspace.calendars.list();
  const enabledCalendars = allCalendars.filter((calendar) => calendar.enabled);
  const enabledIds = new Set(enabledCalendars.map((calendar) => calendar.id));
  const syncTimes = enabledCalendars
    .flatMap(({ lastSync }) => (lastSync ? [lastSync.at] : []))
    .sort();
  const problems = enabledCalendars.flatMap(({ label, lastSync }) => {
    const message = lastSync?.problem ?? lastSync?.notice;
    return message ? [`${label}: ${message}`] : [];
  });

  const events = workspace.calendarEvents
    .list()
    .filter((event) => {
      if (!enabledIds.has(event.calendarId)) return false;
      if (event.allDay) return event.startAt.slice(0, 10) <= to && event.endAt.slice(0, 10) > from;
      const start = Date.parse(event.startAt);
      return start < endMs && Math.max(Date.parse(event.endAt), start + 1) > startMs;
    })
    .sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.startAt.localeCompare(b.startAt);
    });

  return {
    from,
    to,
    calendars: allCalendars.map(toPublicCalendar),
    events,
    syncProblem: problems.join(' ') || null,
    lastSyncedAt: syncTimes.at(-1) ?? null,
  };
}

async function syncOneCalendar(
  workspace: WorkspaceContext,
  services: CalendarServices,
  calendar: StoredCalendar,
  recordAudit = false,
): Promise<void> {
  const now = services.clock.now();
  const at = now.toISOString();
  const secret = readCalendarSecret(workspace, calendar.id);

  /** What the user changed or removed meanwhile stays as they left it. */
  const current = () => {
    const stored = workspace.calendars.find(calendar.id);
    const isSame = readCalendarSecret(workspace, calendar.id)?.url === secret?.url;
    return stored?.enabled && isSame ? stored : null;
  };
  const fail = (problem: string) => {
    const stored = current();
    if (!stored) return;
    const eventCount = stored.lastSync?.eventCount ?? 0;
    workspace.calendars.save({ ...stored, lastSync: { at, eventCount, problem, notice: null } });
  };

  if (!secret) return fail('Its address is not known here. Enter the address again.');

  const headers: Record<string, string> = {
    Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5',
    'User-Agent': 'eng-system/1.0',
  };
  if (calendar.username && secret.password) {
    const login = Buffer.from(`${calendar.username}:${secret.password}`, 'utf8');
    headers.Authorization = `Basic ${login.toString('base64')}`;
  }
  const fetched = await services.calendarFeeds.read({ url: secret.url, headers });
  if (!fetched.ok) return fail(fetched.message);
  if (!/BEGIN:VCALENDAR/i.test(fetched.text)) {
    return fail('The address did not return an iCalendar (.ics) feed. Use the ICS publish link.');
  }

  const { events, leftOut } = await readIcsFeed({
    icsText: fetched.text,
    calendarId: calendar.id,
    calendarLabel: calendar.label,
    provider: calendar.provider,
    windowStartMs: now.getTime() - lookBackMs,
    windowEndMs: now.getTime() + lookAheadMs,
  });
  const stored = current();
  if (!stored) return;
  const notice = noticeOf(leftOut);
  workspace.atomically(() => {
    clearEventsForCalendar(workspace, calendar.id);
    for (const event of events) {
      workspace.calendarEvents.save({ ...event, calendarLabel: stored.label });
    }
    workspace.calendars.save({
      ...stored,
      lastSync: { at, eventCount: events.length, problem: null, notice },
    });
    if (recordAudit) {
      workspace.audit.record('calendar_synced', `${stored.label} (${events.length} events)`);
    }
  });
}

function noticeOf({ unreadable, tooMany }: ReadFeed['leftOut']): string | null {
  const events = (count: number) => (count === 1 ? '1 event' : `${count} events`);
  const parts = [
    tooMany > 0 ? `${events(tooMany)} left out, because this calendar holds too many.` : '',
    unreadable > 0
      ? `${events(unreadable)} left out, because the time or the repetition could not be read.`
      : '',
  ];
  return parts.filter(Boolean).join(' ') || null;
}

function clearEventsForCalendar(workspace: WorkspaceContext, calendarId: string): void {
  for (const existing of workspace.calendarEvents.list()) {
    if (existing.calendarId === calendarId) {
      workspace.calendarEvents.remove(existing.id);
    }
  }
}

function readCalendarSecret(
  workspace: WorkspaceContext,
  calendarId: string,
): StoredCalendarSecret | null {
  const read = workspace.secrets.read(`${secretPrefix}${calendarId}`);
  if (!read.ok) return null;
  try {
    const parsed = JSON.parse(read.secret) as Partial<StoredCalendarSecret>;
    return typeof parsed.url === 'string' && parsed.url
      ? { url: parsed.url, password: parsed.password }
      : null;
  } catch {
    return null;
  }
}

function normalizeCalendarUrl(
  { calendarFeeds }: CalendarServices,
  rawUrl: string,
): Result<{ url: string; host: string }> {
  const withHttps = rawUrl.trim().replace(/^webcals?:\/\//i, 'https://');
  if (!URL.canParse(withHttps)) return refused('invalid', 'Enter a valid calendar feed URL.');
  const url = new URL(withHttps);
  if (url.username || url.password) {
    return refused(
      'invalid',
      'Enter any username and password in the separate fields rather than inside the URL.',
    );
  }
  const refusal = calendarFeeds.refusal(url);
  if (refusal) return refused('invalid', refusal);
  return done({ url: url.href, host: url.hostname });
}

function toPublicCalendar({ username: _, ...publicCalendar }: StoredCalendar): CalendarConnection {
  return publicCalendar;
}
