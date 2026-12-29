import type {
  CalendarConnection,
  CalendarProvider,
  CalendarRefreshMinutes,
  TodayCalendarEvent,
} from '@eng/contracts';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { StoredCalendar } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { parseIcsEvents } from './ics';

const secretPrefix = 'calendar:';
const fetchTimeoutMs = 15_000;
const maxIcsBytes = 5_000_000;
const lookBackMs = 24 * 3_600_000;
const lookAheadMs = 10 * 24 * 3_600_000;

interface StoredCalendarSecret {
  url: string;
  password?: string | undefined;
}

export type CalendarFetcher = (input: {
  url: string;
  headers: Record<string, string>;
  timeoutMs: number;
}) => Promise<{ ok: true; text: string } | { ok: false; message: string }>;

export interface CalendarServices {
  clock: Clock;
  fetchCalendar?: CalendarFetcher | undefined;
  /** Allow loopback URLs in automated tests only. */
  allowLocalAddresses?: boolean | undefined;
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
  const normalized = normalizeCalendarUrl(input.url, Boolean(services.allowLocalAddresses));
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
    const normalized = normalizeCalendarUrl(urlToUse, Boolean(services.allowLocalAddresses));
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

export function readTodayScheduleEvents(
  workspace: WorkspaceContext,
  windowStartMs: number,
  windowEndMs: number,
): {
  calendarsCount: number;
  lastSyncedAt: string | null;
  syncProblem: string | null;
  events: TodayCalendarEvent[];
} {
  const enabledCalendars = workspace.calendars.list().filter((cal) => cal.enabled);
  const enabledIds = new Set(enabledCalendars.map((cal) => cal.id));
  let lastSyncedAt: string | null = null;
  let syncProblem: string | null = null;

  for (const cal of enabledCalendars) {
    if (cal.lastSync?.at && (!lastSyncedAt || cal.lastSync.at > lastSyncedAt)) {
      lastSyncedAt = cal.lastSync.at;
    }
    if (!syncProblem && cal.lastSync?.problem) {
      syncProblem = `${cal.label}: ${cal.lastSync.problem}`;
    }
  }

  const events = workspace.calendarEvents
    .list()
    .filter((event) => {
      if (!enabledIds.has(event.calendarId)) return false;
      const startMs = Date.parse(event.startAt);
      const endMs = Date.parse(event.endAt);
      return endMs > windowStartMs && startMs < windowEndMs;
    })
    .map(({ uid: _, ...publicEvent }) => publicEvent)
    .sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.startAt.localeCompare(b.startAt);
    });

  return {
    calendarsCount: enabledCalendars.length,
    lastSyncedAt,
    syncProblem,
    events,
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
  if (!secret) {
    const failed: StoredCalendar = {
      ...calendar,
      lastSync: {
        at,
        eventCount: 0,
        problem: 'Calendar feed URL is missing. Paste the feed URL again under Integrations.',
      },
    };
    workspace.calendars.save(failed);
    return;
  }

  const headers: Record<string, string> = {
    Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5',
    'User-Agent': 'eng-system/1.0',
  };
  if (calendar.username && secret.password) {
    const encoded = Buffer.from(`${calendar.username}:${secret.password}`, 'utf8').toString(
      'base64',
    );
    headers.Authorization = `Basic ${encoded}`;
  }

  const fetcher = services.fetchCalendar ?? defaultFetchCalendar;
  const fetched = await fetcher({ url: secret.url, headers, timeoutMs: fetchTimeoutMs });
  if (!fetched.ok) {
    workspace.calendars.save({
      ...calendar,
      lastSync: { at, eventCount: 0, problem: fetched.message },
    });
    return;
  }

  if (!/BEGIN:VCALENDAR/i.test(fetched.text)) {
    workspace.calendars.save({
      ...calendar,
      lastSync: {
        at,
        eventCount: 0,
        problem: 'The address did not return an iCalendar (.ics) feed. Use the ICS publish link.',
      },
    });
    return;
  }

  const windowStartMs = now.getTime() - lookBackMs;
  const windowEndMs = now.getTime() + lookAheadMs;
  const parsed = parseIcsEvents({
    icsText: fetched.text,
    calendarId: calendar.id,
    calendarLabel: calendar.label,
    provider: calendar.provider,
    windowStartMs,
    windowEndMs,
  });

  workspace.atomically(() => {
    clearEventsForCalendar(workspace, calendar.id);
    for (const event of parsed) {
      workspace.calendarEvents.save(event);
    }
    workspace.calendars.save({
      ...calendar,
      lastSync: { at, eventCount: parsed.length, problem: null },
    });
    if (recordAudit) {
      workspace.audit.record('calendar_synced', `${calendar.label} (${parsed.length} events)`);
    }
  });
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
  rawUrl: string,
  allowLocalAddresses: boolean,
): Result<{ url: string; host: string }> {
  const replaced = rawUrl
    .trim()
    .replace(/^webcals:\/\//i, 'https://')
    .replace(/^webcal:\/\//i, 'https://');
  let parsed: URL;
  try {
    parsed = new URL(replaced);
  } catch {
    return refused('invalid', 'Enter a valid calendar feed URL.');
  }
  if (parsed.protocol !== 'https:' && !(allowLocalAddresses && parsed.protocol === 'http:')) {
    return refused('invalid', 'Calendar feeds must use HTTPS (or webcal://).');
  }
  if (parsed.username || parsed.password) {
    return refused(
      'invalid',
      'Enter any username and password in the separate fields rather than inside the URL.',
    );
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!allowLocalAddresses && isPrivateOrLocalHost(hostname)) {
    return refused(
      'invalid',
      'Calendar feeds must point to a calendar provider, not a local address.',
    );
  }
  return done({ url: parsed.toString(), host: hostname });
}

function isPrivateOrLocalHost(hostname: string): boolean {
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname === '::1' ||
    hostname === '[::1]'
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!ipv4) return false;
  const [a = 0, b = 0] = [Number(ipv4[1]), Number(ipv4[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

const defaultFetchCalendar: CalendarFetcher = async ({ url, headers, timeoutMs }) => {
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return {
        ok: false,
        message:
          response.status === 401 || response.status === 403
            ? `The calendar server refused access (HTTP ${response.status}). Check the ICS link or credentials.`
            : `The calendar server answered HTTP ${response.status}.`,
      };
    }
    const reader = response.body?.getReader();
    if (!reader) return { ok: true, text: '' };
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done: finished, value } = await reader.read();
      if (finished) break;
      total += value.byteLength;
      if (total > maxIcsBytes) {
        await reader.cancel();
        return { ok: false, message: 'This calendar feed is larger than 5 MB.' };
      }
      chunks.push(value);
    }
    return { ok: true, text: new TextDecoder().decode(Buffer.concat(chunks)) };
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'TimeoutError'
        ? 'The calendar server did not answer in time.'
        : 'Could not reach the calendar server.';
    return { ok: false, message };
  }
};

function toPublicCalendar({ username: _, ...publicCalendar }: StoredCalendar): CalendarConnection {
  return publicCalendar;
}
