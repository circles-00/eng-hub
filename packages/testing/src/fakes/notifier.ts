import type { NotificationSettings } from '@eng/contracts';
import type {
  NotificationMessage,
  NotificationStore,
  Notifier,
  StoredPushSubscription,
  StoredVapidKeys,
} from '@eng/core';

export function createFakeNotifier(publicKey: string | null = 'fake-vapid-public-key') {
  const sent: NotificationMessage[] = [];
  const notifier: Notifier = {
    publicKey,
    async send(message) {
      sent.push(message);
    },
  };
  return { notifier, sent };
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
