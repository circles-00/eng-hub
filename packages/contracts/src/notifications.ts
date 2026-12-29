import { z } from 'zod';
import { doneSchema } from './done';
import type { RouteContract } from './route';

const clockTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM format, such as 22:00.');

export const quietHoursSchema = z.object({
  enabled: z.boolean(),
  start: clockTimeSchema,
  end: clockTimeSchema,
  timeZone: z.string().trim().min(1).max(100),
});

export type QuietHours = z.infer<typeof quietHoursSchema>;

export const notificationSettingsSchema = z.object({
  /** Off by default per workspace (AG-7). */
  enabled: z.boolean(),
  quietHours: quietHoursSchema,
  /** Agent IDs muted in this workspace. */
  mutedAgentIds: z.array(z.string()),
});

export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;

export const pushSubscriptionSchema = z.object({
  endpoint: z.url(),
  keys: z.object({
    p256dh: z.string().min(1).max(512),
    auth: z.string().min(1).max(512),
  }),
});

export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export const readNotificationSettingsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/notifications/settings',
  response: z.object({
    settings: notificationSettingsSchema,
    /** Public VAPID application server key for browser PushManager.subscribe, or null. */
    pushPublicKey: z.string().nullable(),
    /** Whether at least one browser push subscription is saved on this hub. */
    hasSubscriptions: z.boolean(),
  }),
} as const satisfies RouteContract;

export const saveNotificationSettingsRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/notifications/settings',
  body: z.object({
    enabled: z.boolean(),
    quietHours: quietHoursSchema,
  }),
  response: z.object({
    settings: notificationSettingsSchema,
  }),
} as const satisfies RouteContract;

export const muteAgentNotificationsRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/agents/:agentId/mute',
  body: z.object({ muted: z.boolean() }),
  response: z.object({ muted: z.boolean() }),
} as const satisfies RouteContract;

export const savePushSubscriptionRoute = {
  method: 'POST',
  path: '/api/push/subscriptions',
  body: z.object({
    subscription: pushSubscriptionSchema,
  }),
  response: z.object({ id: z.string() }),
} as const satisfies RouteContract;

export const removePushSubscriptionRoute = {
  method: 'DELETE',
  path: '/api/push/subscriptions',
  body: z.object({ endpoint: z.url() }),
  response: doneSchema,
} as const satisfies RouteContract;
