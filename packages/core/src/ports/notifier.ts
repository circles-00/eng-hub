import type { NotificationSettings } from '@eng/contracts';

export type NotificationKind =
  'agent_needs_you' | 'agent_finished' | 'agent_failed' | 'review_finished';

export interface NotificationAction {
  /** Machine action key handled by the service worker, e.g. `answer:1`. */
  action: string;
  title: string;
}

export interface NotificationMessage {
  workspaceId: string;
  kind: NotificationKind;
  title: string;
  body: string;
  /** Workspace-scoped path so opening the notification lands in the right workspace (WS-4, AG-7). */
  url: string;
  tag: string;
  agentId?: string | undefined;
  questionId?: string | undefined;
  actions?: NotificationAction[] | undefined;
}

/** One that the user is told. Every way that it reaches a device has the same ID. */
export interface SentNotification extends NotificationMessage {
  id: string;
}

/** The pages of the app that are open. */
export interface OpenPages {
  /** Whether the user is looking at this address. */
  isShown(url: string): boolean;
  tell(message: SentNotification): void;
}

/** Delivers notifications to the user's devices (e.g. Web Push). */
export interface Notifier {
  /** Public VAPID key for browser PushManager.subscribe, or null if push is not configured. */
  readonly publicKey: string | null;
  send(message: SentNotification): Promise<void>;
}

export interface StoredPushSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: string;
}

export interface StoredVapidKeys {
  publicKey: string;
  privateKeyJwk: string;
}

export interface StoredWorkspaceNotificationSettings extends NotificationSettings {
  id: string;
}

export interface NotificationStore {
  readSettings(workspaceId: string): NotificationSettings | undefined;
  saveSettings(workspaceId: string, settings: NotificationSettings): void;
  listSubscriptions(): StoredPushSubscription[];
  saveSubscription(subscription: StoredPushSubscription): void;
  removeSubscriptionByEndpoint(endpoint: string): boolean;
  readVapidKeys(): StoredVapidKeys | undefined;
  saveVapidKeys(keys: StoredVapidKeys): void;
}
