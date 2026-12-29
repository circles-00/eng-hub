import type { NotificationSettings } from '@eng/contracts';
import type {
  NotificationStore,
  Notifier,
  OpenPages,
  SentNotification,
  StoredPushSubscription,
  StoredVapidKeys,
} from '@eng/core';

export function createFakeNotifier(publicKey: string | null = 'fake-vapid-public-key') {
  const sent: SentNotification[] = [];
  const notifier: Notifier = {
    publicKey,
    async send(message) {
      sent.push(message);
    },
  };
  return { notifier, sent };
}

/** One page that shows `shown`, and is told what is new. */
export function createFakeOpenPages(shown: string | null = null) {
  const told: SentNotification[] = [];
  const pages: OpenPages = {
    isShown: (url) => url === shown,
    tell: (message) => void told.push(message),
  };
  return { pages, told };
}

export function createFakeNotificationStore(): NotificationStore {
  const settingsByWorkspace = new Map<string, NotificationSettings>();
  const subscriptions = new Map<string, StoredPushSubscription>();
  let vapid: StoredVapidKeys | undefined;

  return {
    readSettings: (workspaceId) => settingsByWorkspace.get(workspaceId),
    saveSettings: (workspaceId, settings) => {
      settingsByWorkspace.set(workspaceId, {
        ...settings,
        quietHours: { ...settings.quietHours },
        mutedAgentIds: [...settings.mutedAgentIds],
      });
    },
    listSubscriptions: () => [...subscriptions.values()],
    saveSubscription: (sub) => {
      subscriptions.set(sub.endpoint, { ...sub });
    },
    removeSubscriptionByEndpoint: (endpoint) => subscriptions.delete(endpoint),
    readVapidKeys: () => (vapid ? { ...vapid } : undefined),
    saveVapidKeys: (keys) => {
      vapid = { ...keys };
    },
  };
}
