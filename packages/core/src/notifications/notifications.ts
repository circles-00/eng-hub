import type { NotificationSettings, QuietHours } from '@eng/contracts';
import { newId } from '../new-id';
import { plainLine, plainText } from '../plain-text';
import type { Clock } from '../ports/clock';
import type { WorkspaceRepository } from '../ports/hub-repositories';
import type {
  NotificationMessage,
  NotificationStore,
  Notifier,
  OpenPages,
  SentNotification,
} from '../ports/notifier';

export function defaultNotificationSettings(): NotificationSettings {
  return {
    enabled: false,
    quietHours: {
      enabled: false,
      start: '22:00',
      end: '08:00',
      timeZone: 'UTC',
    },
    mutedAgentIds: [],
  };
}

export function readWorkspaceNotificationSettings(
  store: Pick<NotificationStore, 'readSettings'>,
  workspaceId: string,
): NotificationSettings {
  return store.readSettings(workspaceId) ?? defaultNotificationSettings();
}

export function saveWorkspaceNotificationSettings(
  store: Pick<NotificationStore, 'readSettings' | 'saveSettings'>,
  workspaceId: string,
  change: { enabled: boolean; quietHours: QuietHours },
): NotificationSettings {
  const existing = readWorkspaceNotificationSettings(store, workspaceId);
  const next: NotificationSettings = {
    enabled: change.enabled,
    quietHours: change.quietHours,
    mutedAgentIds: existing.mutedAgentIds,
  };
  store.saveSettings(workspaceId, next);
  return next;
}

export function setAgentMuted(
  store: Pick<NotificationStore, 'readSettings' | 'saveSettings'>,
  workspaceId: string,
  agentId: string,
  muted: boolean,
): boolean {
  const existing = readWorkspaceNotificationSettings(store, workspaceId);
  const set = new Set(existing.mutedAgentIds);
  if (muted) set.add(agentId);
  else set.delete(agentId);
  store.saveSettings(workspaceId, { ...existing, mutedAgentIds: [...set] });
  return muted;
}

/**
 * Returns whether `now` falls inside the configured quiet hours in the configured time zone.
 * Handles both overnight ranges (e.g. 22:00 to 08:00) and same-day ranges (e.g. 13:00 to 14:00).
 */
export function isInQuietHours(quietHours: QuietHours, now: Date): boolean {
  if (!quietHours.enabled) return false;
  const startMinutes = parseMinutes(quietHours.start);
  const endMinutes = parseMinutes(quietHours.end);
  if (startMinutes === endMinutes) return false;

  const currentMinutes = localMinutesInTimeZone(now, quietHours.timeZone);
  if (startMinutes < endMinutes) {
    return currentMinutes >= startMinutes && currentMinutes < endMinutes;
  }
  // Overnight window, e.g. 22:00 -> 08:00.
  return currentMinutes >= startMinutes || currentMinutes < endMinutes;
}

export function shouldNotify(
  settings: NotificationSettings,
  message: Pick<NotificationMessage, 'agentId'>,
  now: Date,
): boolean {
  if (!settings.enabled) return false;
  if (isInQuietHours(settings.quietHours, now)) return false;
  if (message.agentId && settings.mutedAgentIds.includes(message.agentId)) return false;
  return true;
}

/** Browsers show no more buttons on a notification than this. */
const mostOnDevice = 2;

export function createNotificationDispatcher({
  workspaces,
  store,
  notifier,
  pages,
  clock,
  onError,
}: {
  workspaces: Pick<WorkspaceRepository, 'find'>;
  store: Pick<NotificationStore, 'readSettings'>;
  notifier: Notifier;
  pages: OpenPages;
  clock: Clock;
  onError: (error: unknown) => void;
}) {
  /** Undefined when the user is not to be told. */
  function prepare(message: NotificationMessage): SentNotification | undefined {
    const { workspaceId, title, body, url, actions } = message;
    if (workspaces.find(workspaceId)?.archived) return undefined;
    const settings = readWorkspaceNotificationSettings(store, workspaceId);
    if (!shouldNotify(settings, message, clock.now()) || pages.isShown(url)) return undefined;
    return {
      ...message,
      id: newId(),
      title: plainLine(title),
      body: plainText(body),
      actions: actions?.map((each) => ({ ...each, title: plainLine(each.title) })),
    };
  }

  return {
    /** For a page that has just connected: what waited before that, by the same rules. */
    remind(message: NotificationMessage, tell: (sent: SentNotification) => void): void {
      const sent = prepare(message);
      if (sent) tell(sent);
    },

    async dispatch(message: NotificationMessage): Promise<boolean> {
      const sent = prepare(message);
      if (!sent) return false;
      pages.tell(sent);
      // The answers that a device leaves out could be the ones that refuse.
      const fits = (sent.actions?.length ?? 0) <= mostOnDevice;
      try {
        await notifier.send(fits ? sent : { ...sent, actions: undefined });
        return true;
      } catch (error) {
        onError(error);
        return false;
      }
    },
  };
}

function parseMinutes(hhmm: string): number {
  const [hours, minutes] = hhmm.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

function localMinutesInTimeZone(now: Date, timeZone: string): number {
  const safeZone = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: safeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return true;
  } catch {
    return false;
  }
}
