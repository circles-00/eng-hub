import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type AuditLog,
  type Clock,
  type ConnectionRepository,
  type SecretStore,
  type WorkspaceContext,
  type WorkspaceContexts,
  WorkspaceDamaged,
} from '@eng/core';
import { asc, getTableColumns as columnsOf, desc, eq, lt } from 'drizzle-orm';
import { closeDatabase, type OpenDatabase, openDatabase } from '../open-database';
import { openChangeRecords, openRecords } from './records';
import {
  agentSettings,
  agents,
  aiReviews,
  auditEntries,
  calendarEvents,
  calendars,
  changeLists,
  changes,
  connections,
  dayNotes,
  details,
  diffs,
  followUps,
  library,
  machines,
  mcpConnections,
  projectLibrary,
  projects,
  prompts,
  redmineLinks,
  redmineSettings,
  remarks,
  removedTimeEntries,
  reviewSettings,
  secrets,
  sharedItemsOn,
  submissions,
  timeEntries,
  toolUsage,
  userQuestions,
  viewedFiles,
} from './schema';
import { keyLength, seal, unseal } from './sealed-secret';

const migrationsFolder = fileURLToPath(new URL('../../migrations/workspace', import.meta.url));

interface Options {
  dataFolder: string;
  /** Encrypts secrets. Without it they can't be read again. */
  key: Uint8Array;
  clock: Clock;
}

/** One database file per workspace, opened when first needed and then kept open. */
export function openWorkspaceDatabases({
  dataFolder,
  key,
  clock,
}: Options): WorkspaceContexts & { close(): void } {
  if (key.length !== keyLength) throw new Error(`The key must be ${keyLength} bytes long`);
  const opened = new Map<string, { db: OpenDatabase; context: WorkspaceContext }>();

  const fileOf = (workspaceId: string) =>
    join(dataFolder, 'workspaces', workspaceId, 'workspace.sqlite');

  function openFile(workspaceId: string, create: boolean): WorkspaceContext {
    const db = openDatabase({
      file: fileOf(workspaceId),
      create,
      migrationsFolder,
      backupsFolder: join(dataFolder, 'backups'),
      name: `workspace-${workspaceId}`,
      clock,
    });
    const context: WorkspaceContext = {
      id: workspaceId,
      connections: connectionRepository(db),
      secrets: secretStore(db, key, workspaceId),
      audit: auditLog(db, clock),
      machines: openRecords(db, machines),
      agents: openRecords(db, agents),
      prompts: openRecords(db, prompts),
      library: openRecords(db, library),
      sharedItemsOn: openRecords(db, sharedItemsOn),
      projectLibrary: openRecords(db, projectLibrary),
      mcpConnections: openRecords(db, mcpConnections),
      userQuestions: openRecords(db, userQuestions),
      projects: openRecords(db, projects),
      changes: openRecords(db, changes),
      changeLists: openRecords(db, changeLists),
      details: openChangeRecords(db, details),
      diffs: openChangeRecords(db, diffs),
      remarks: openChangeRecords(db, remarks),
      viewedFiles: openChangeRecords(db, viewedFiles),
      submissions: openChangeRecords(db, submissions),
      aiReviews: openChangeRecords(db, aiReviews),
      followUps: openChangeRecords(db, followUps),
      reviewSettings: openRecords(db, reviewSettings),
      agentSettings: openRecords(db, agentSettings),
      toolUsage: openRecords(db, toolUsage),
      calendars: openRecords(db, calendars),
      calendarEvents: openRecords(db, calendarEvents),
      timeEntries: openRecords(db, timeEntries),
      removedTimeEntries: openRecords(db, removedTimeEntries),
      dayNotes: openRecords(db, dayNotes),
      redmineSettings: openRecords(db, redmineSettings),
      redmineLinks: openRecords(db, redmineLinks),
      atomically: (work) => db.$client.transaction(work).immediate(),
    };
    opened.set(workspaceId, { db, context });
    return context;
  }

  return {
    create(workspaceId) {
      checkId(workspaceId);
      if (existsSync(fileOf(workspaceId))) throw new Error('This workspace already has a database');
      return openFile(workspaceId, true);
    },
    open(workspaceId) {
      checkId(workspaceId);
      const existing = opened.get(workspaceId);
      // Linux keeps a deleted file usable while it is open, but what is written there is lost.
      if (existing && existsSync(fileOf(workspaceId))) return existing.context;
      existing?.db.$client.close();
      opened.delete(workspaceId);
      try {
        return openFile(workspaceId, false);
      } catch (error) {
        throw new WorkspaceDamaged(workspaceId, error);
      }
    },
    close() {
      for (const { db } of opened.values()) closeDatabase(db);
      opened.clear();
    },
  };
}

// It becomes a folder name.
function checkId(workspaceId: string): void {
  if (!/^[a-z0-9]+$/.test(workspaceId)) throw new Error('Not a workspace ID');
}

function connectionRepository(db: OpenDatabase): ConnectionRepository {
  const { position, ...columns } = columnsOf(connections);
  return {
    list: () => db.select(columns).from(connections).orderBy(asc(position)).all(),
    find: (id) => db.select(columns).from(connections).where(eq(connections.id, id)).get(),
    add: (connection) => void db.insert(connections).values(connection).run(),
    saveCheck: (id, lastCheck) =>
      void db.update(connections).set({ lastCheck }).where(eq(connections.id, id)).run(),
    remove: (id) => void db.delete(connections).where(eq(connections.id, id)).run(),
  };
}

function secretStore(db: OpenDatabase, key: Uint8Array, workspaceId: string): SecretStore {
  const placeOf = (id: string) => `${workspaceId}/${id}`;
  return {
    save(id, secret) {
      const sealed = seal(secret, key, placeOf(id));
      db.insert(secrets)
        .values({ id, sealed })
        .onConflictDoUpdate({ target: secrets.id, set: { sealed } })
        .run();
    },
    read(id) {
      const row = db.select().from(secrets).where(eq(secrets.id, id)).get();
      if (!row) return { ok: false, reason: 'missing' };
      const secret = unseal(row.sealed, key, placeOf(id));
      return secret === undefined ? { ok: false, reason: 'unreadable' } : { ok: true, secret };
    },
    remove: (id) => void db.delete(secrets).where(eq(secrets.id, id)).run(),
  };
}

function auditLog(db: OpenDatabase, clock: Clock): AuditLog {
  return {
    record: (action, subject) =>
      void db.insert(auditEntries).values({ at: clock.now().toISOString(), action, subject }).run(),
    page({ before, size }) {
      // One more than asked for shows whether there are older ones.
      const rows = db
        .select()
        .from(auditEntries)
        .where(before === undefined ? undefined : lt(auditEntries.id, Number(before)))
        .orderBy(desc(auditEntries.id))
        .limit(size + 1)
        .all();
      const entries = rows.slice(0, size).map((row) => ({ ...row, id: String(row.id) }));
      return { entries, older: rows.length > size ? (entries.at(-1)?.id ?? null) : null };
    },
  };
}
