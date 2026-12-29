import type { NotificationSettings, WorkspaceColour } from '@eng/contracts';
import type { OwedStop, StoredItem } from '@eng/core';
import { blob, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { records } from '../record-columns';

export const workspaces = sqliteTable('workspaces', {
  position: integer().primaryKey({ autoIncrement: true }),
  id: text().notNull().unique(),
  name: text().notNull(),
  colour: text().$type<WorkspaceColour>().notNull(),
  archived: integer({ mode: 'boolean' }).notNull(),
});

/** Holds at most the row with ID 1. */
export const passwords = sqliteTable('passwords', {
  id: integer().primaryKey(),
  hash: text().notNull(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: text().primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    device: text().notNull(),
    signedInAt: text('signed_in_at').notNull(),
    lastSeenAt: text('last_seen_at').notNull(),
    expiresAt: text('expires_at').notNull(),
  },
  (table) => [index('sessions_expires_at').on(table.expiresAt)],
);

export const passkeys = sqliteTable('passkeys', {
  position: integer().primaryKey({ autoIncrement: true }),
  id: text().notNull().unique(),
  name: text().notNull(),
  host: text().notNull(),
  publicKey: blob('public_key', { mode: 'buffer' }).notNull(),
  counter: integer().notNull(),
  createdAt: text('created_at').notNull(),
  lastUsedAt: text('last_used_at'),
});

/** Rules, skills and agent profiles for every workspace that switches them on. */
export const sharedItems = sqliteTable('shared_items', records<StoredItem>());

/** Holds at most the row with ID 1: points to the single running timer across workspaces. */
export const runningTimer = sqliteTable('running_timer', {
  id: integer().primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  entryId: text('entry_id').notNull(),
});

export const owedStops = sqliteTable('owed_stops', records<OwedStop>());

export const workspaceNotificationSettings = sqliteTable('workspace_notification_settings', {
  workspaceId: text('workspace_id').primaryKey(),
  settings: text({ mode: 'json' }).$type<NotificationSettings>().notNull(),
});

export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id: text().primaryKey(),
  endpoint: text().notNull().unique(),
  p256dh: text().notNull(),
  auth: text().notNull(),
  createdAt: text('created_at').notNull(),
});

/** Holds at most the row with ID 1: the hub's VAPID keypair for Web Push. */
export const vapidKeys = sqliteTable('vapid_keys', {
  id: integer().primaryKey(),
  publicKey: text('public_key').notNull(),
  privateKeyJwk: text('private_key_jwk').notNull(),
});
