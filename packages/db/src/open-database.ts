import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Clock } from '@eng/core';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';

export interface DatabaseOptions {
  file: string;
  /** Without this, a missing or empty file is an error and stays as it is. */
  create: boolean;
  migrationsFolder: string;
  backupsFolder: string;
  /** Starts the names of its backups. */
  name: string;
  clock: Clock;
}

/** Opens a database and brings it up to date, after a backup if it held anything. */
export function openDatabase(options: DatabaseOptions) {
  const { file, create } = options;
  if (create) makePrivateFolder(dirname(file));
  const client = new Database(file, { create, readwrite: true, strict: true });
  try {
    if (!create && lastMigration(client) === undefined) throw new Error(`${file} holds no data`);
    client.run('PRAGMA journal_mode = WAL');
    client.run('PRAGMA busy_timeout = 5000');
    const db = drizzle(client);
    if (needsMigration(client, options)) {
      if (lastMigration(client) !== undefined) backUp(client, options);
      migrate(db, { migrationsFolder: options.migrationsFolder });
    }
    // The hub answers nobody while it waits here, so it gives up long before a person would.
    client.run('PRAGMA busy_timeout = 250');
    return db;
  } catch (error) {
    client.close();
    throw error;
  }
}

/** Whether it failed because another program is writing, or holds the database. */
export function isDatabaseLocked(error: unknown): boolean {
  return hasCode(error, /^SQLITE_(BUSY|LOCKED)/);
}

export function isDiskFull(error: unknown): boolean {
  // `SHMSIZE` is a database that nobody had open, and that found no room to be opened.
  return hasCode(error, /^(SQLITE_FULL|ENOSPC|EDQUOT|SQLITE_IOERR_SHMSIZE)$/);
}

export function isDatabaseDamaged(error: unknown): boolean {
  return hasCode(error, /^SQLITE_(CORRUPT|NOTADB)/);
}

function hasCode(error: unknown, codes: RegExp): boolean {
  if (!(error instanceof Error)) return false;
  return ('code' in error && codes.test(String(error.code))) || hasCode(error.cause, codes);
}

export type OpenDatabase = ReturnType<typeof openDatabase>;

/** Leaves everything in the one file, so that copying only that file loses nothing. */
export function closeDatabase({ $client: client }: OpenDatabase): void {
  client.run('PRAGMA wal_checkpoint(TRUNCATE)');
  client.close();
}

export function makePrivateFolder(folder: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
}

function needsMigration(client: Database, { file, migrationsFolder }: DatabaseOptions): boolean {
  const newest = Math.max(
    ...readMigrationFiles({ migrationsFolder }).map(({ folderMillis }) => folderMillis),
  );
  const last = lastMigration(client) ?? 0;
  if (last > newest) throw new Error(`${file} was written by a newer version of the hub`);
  return last < newest;
}

/** When the last migration that was applied here was made. That is how Drizzle orders them. */
function lastMigration(client: Database): number | undefined {
  const table = client
    .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'")
    .get();
  if (!table) return undefined;
  const row = client
    .query<{ last: number | null }, []>('SELECT max(created_at) AS last FROM __drizzle_migrations')
    .get();
  return row?.last ?? undefined;
}

function backUp(client: Database, { backupsFolder, name, clock }: DatabaseOptions): void {
  makePrivateFolder(backupsFolder);
  const time = clock.now().toISOString().replaceAll(':', '-');
  client.query('VACUUM INTO ?').run(join(backupsFolder, `${name}-${time}.sqlite`));
}
