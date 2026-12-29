import {
  muteAgentNotificationsRoute,
  readNotificationSettingsRoute,
  removePushSubscriptionRoute,
  saveNotificationSettingsRoute,
  savePushSubscriptionRoute,
} from '@eng/contracts';
import {
  type Clock,
  done,
  type NotificationStore,
  type Notifier,
  newId,
  readWorkspaceNotificationSettings,
  refused,
  saveWorkspaceNotificationSettings,
  setAgentMuted,
} from '@eng/core';
import type { Hono } from 'hono';
import { addRoute } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';
import { workspaceRoute } from './workspace-route';

export function addHubPushRoutes(
  app: Hono<HubEnv>,
  { notifications, clock }: { notifications: NotificationStore; clock: Clock },
): void {
  addRoute(app, savePushSubscriptionRoute, ({ body }) => {
    const id = newId();
    notifications.saveSubscription({
      id,
      endpoint: body.subscription.endpoint,
      p256dh: body.subscription.keys.p256dh,
      auth: body.subscription.keys.auth,
      createdAt: clock.now().toISOString(),
    });
    return done({ id });
  });
  addRoute(app, removePushSubscriptionRoute, ({ body }) => {
    notifications.removeSubscriptionByEndpoint(body.endpoint);
    return done({ done: true });
  });
}

export function notificationRoutes({
  notifications,
  notifier,
}: {
  notifications: NotificationStore;
  notifier: Notifier;
}) {
  return [
    workspaceRoute(readNotificationSettingsRoute, (workspace) =>
      done({
        settings: readWorkspaceNotificationSettings(notifications, workspace.id),
        pushPublicKey: notifier.publicKey,
        hasSubscriptions: notifications.listSubscriptions().length > 0,
      }),
    ),
    workspaceRoute(saveNotificationSettingsRoute, (workspace, { body }) =>
      done({
        settings: saveWorkspaceNotificationSettings(notifications, workspace.id, body),
      }),
    ),
    workspaceRoute(muteAgentNotificationsRoute, (workspace, { params, body }) => {
      if (!workspace.agents.find(params.agentId)) {
        return refused('not_found', 'This agent does not exist in this workspace.');
      }
      return done({
        muted: setAgentMuted(notifications, workspace.id, params.agentId, body.muted),
      });
    }),
  ];
}
