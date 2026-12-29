import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  Clock,
  LoginStore,
  NotificationStore,
  PasskeyRepository,
  PasswordRepository,
  RunningTimerRepository,
  SessionRepository,
  WorkspaceRepository,
} from '@eng/core';
import { asc, getTableColumns as columnsOf, desc, eq, lte } from 'drizzle-orm';
import { closeDatabase, type OpenDatabase, openDatabase } from '../open-database';
import { openRecords } from '../workspace/records';
import {
  owedStops,
  passkeys,
  passwords,
  pushSubscriptions,
  runningTimer,
  sessions,
  sharedItems,
  vapidKeys,
  workspaceNotificationSettings,
  workspaces,
} from './schema';

const migrationsFolder = fileURLToPath(new URL('../../migrations/hub', import.meta.url));

export function openHubDatabase({ dataFolder, clock }: { dataFolder: string; clock: Clock }) {
  const db = openDatabase({
    file: join(dataFolder, 'hub.sqlite'),
    create: true,
    migrationsFolder,
    backupsFolder: join(dataFolder, 'backups'),
    name: 'hub',
    clock,
  });
  const login: LoginStore = {
    passwords: passwordRepository(db),
    sessions: sessionRepository(db),
    passkeys: passkeyRepository(db),
    // Immediate: takes the write lock before the first read, and not at the first change.
    atomically: (work) => db.$client.transaction(work).immediate(),
  };
  return {
    workspaces: workspaceRepository(db),
    sharedItems: openRecords(db, sharedItems),
    runningTimer: runningTimerRepository(db),
    notifications: notificationStore(db),
    login,
    close: () => closeDatabase(db),
  };
}

function notificationStore(db: OpenDatabase): NotificationStore {
  return {
    readSettings: (workspaceId) =>
      db
        .select()
        .from(workspaceNotificationSettings)
        .where(eq(workspaceNotificationSettings.workspaceId, workspaceId))
        .get()?.settings,
    saveSettings: (workspaceId, settings) =>
      void db
        .insert(workspaceNotificationSettings)
        .values({ workspaceId, settings })
        .onConflictDoUpdate({
          target: workspaceNotificationSettings.workspaceId,
          set: { settings },
        })
        .run(),
    listSubscriptions: () => db.select().from(pushSubscriptions).all(),
    saveSubscription: (subscription) =>
      void db
        .insert(pushSubscriptions)
        .values(subscription)
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: {
            id: subscription.id,
            p256dh: subscription.p256dh,
            auth: subscription.auth,
            createdAt: subscription.createdAt,
          },
        })
        .run(),
    removeSubscriptionByEndpoint: (endpoint) =>
      db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint)).returning().all()
        .length > 0,
    readVapidKeys() {
      const row = db.select().from(vapidKeys).where(eq(vapidKeys.id, 1)).get();
      return row ? { publicKey: row.publicKey, privateKeyJwk: row.privateKeyJwk } : undefined;
    },
    saveVapidKeys: ({ publicKey, privateKeyJwk }) =>
      void db
        .insert(vapidKeys)
        .values({ id: 1, publicKey, privateKeyJwk })
        .onConflictDoUpdate({
          target: vapidKeys.id,
          set: { publicKey, privateKeyJwk },
        })
        .run(),
  };
}

function runningTimerRepository(db: OpenDatabase): RunningTimerRepository {
  return {
    read() {
      const row = db.select().from(runningTimer).where(eq(runningTimer.id, 1)).get();
      return row ? { workspaceId: row.workspaceId, entryId: row.entryId } : undefined;
    },
    set({ workspaceId, entryId }) {
      db.insert(runningTimer)
        .values({ id: 1, workspaceId, entryId })
        .onConflictDoUpdate({
          target: runningTimer.id,
          set: { workspaceId, entryId },
        })
        .run();
    },
    clear() {
      db.delete(runningTimer).where(eq(runningTimer.id, 1)).run();
    },
    owedStops: openRecords(db, owedStops),
  };
}

function workspaceRepository(db: OpenDatabase): WorkspaceRepository {
  const { position, ...columns } = columnsOf(workspaces);
  return {
    list: () => db.select(columns).from(workspaces).orderBy(asc(position)).all(),
    find: (id) => db.select(columns).from(workspaces).where(eq(workspaces.id, id)).get(),
    add: (workspace) => void db.insert(workspaces).values(workspace).run(),
    update: ({ id, ...change }) =>
      void db.update(workspaces).set(change).where(eq(workspaces.id, id)).run(),
  };
}

function passwordRepository(db: OpenDatabase): PasswordRepository {
  return {
    read: () => db.select().from(passwords).get()?.hash,
    saveFirst: (hash) =>
      db.insert(passwords).values({ id: 1, hash }).onConflictDoNothing().returning().all().length >
      0,
    replace: (hash) => void db.update(passwords).set({ hash }).run(),
  };
}

function sessionRepository(db: OpenDatabase): SessionRepository {
  return {
    list: () => db.select().from(sessions).orderBy(desc(sessions.lastSeenAt)).all(),
    findByTokenHash: (tokenHash) =>
      db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).get(),
    add: (session) => void db.insert(sessions).values(session).run(),
    markSeen: (id, at) =>
      void db.update(sessions).set({ lastSeenAt: at }).where(eq(sessions.id, id)).run(),
    remove: (id) => db.delete(sessions).where(eq(sessions.id, id)).returning().all().length > 0,
    removeExpired: (now) => void db.delete(sessions).where(lte(sessions.expiresAt, now)).run(),
  };
}

function passkeyRepository(db: OpenDatabase): PasskeyRepository {
  const { position, ...columns } = columnsOf(passkeys);
  const fromRow = <Row extends { publicKey: Buffer }>(row: Row) => ({
    ...row,
    publicKey: new Uint8Array(row.publicKey),
  });
  return {
    list: () => db.select(columns).from(passkeys).orderBy(asc(position)).all().map(fromRow),
    find(id) {
      const row = db.select(columns).from(passkeys).where(eq(passkeys.id, id)).get();
      return row && fromRow(row);
    },
    add: ({ publicKey, ...passkey }) =>
      void db
        .insert(passkeys)
        .values({ ...passkey, publicKey: Buffer.from(publicKey) })
        .run(),
    markUsed: (id, { counter, at }) =>
      void db.update(passkeys).set({ counter, lastUsedAt: at }).where(eq(passkeys.id, id)).run(),
    remove: (id) => db.delete(passkeys).where(eq(passkeys.id, id)).returning().all().length > 0,
  };
}
