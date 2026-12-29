import { Database } from 'bun:sqlite';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { Clock } from '@eng/core';
import { holdData } from './hold-data';
import { isDatabaseDamaged, isDiskFull, makePrivateFolder } from './open-database';

const snapshotPrefix = 'snapshot-';
const defaultKeepDays = 14;
const dayMs = 24 * 60 * 60 * 1000;

export interface BackupManifest {
  version: 1;
  createdAt: string;
  workspaces: string[];
  /** Those that could not be copied. Backups from before this was kept don't have it. */
  failed?: string[];
  /** Secrets are encrypted with HUB_KEY_FILE outside the data folder; backups never include it. */
  secretKeyExcluded: true;
}

interface FailedCopy {
  workspace: string;
  error: unknown;
}

export interface BackupResult {
  folder: string;
  createdAt: string;
  workspaces: string[];
  failed: FailedCopy[];
  pruned: string[];
}

export interface BackupEntry {
  name: string;
  folder: string;
  /** Null for one that was never finished. */
  createdAt: string | null;
  workspaces: string[];
  failed: string[];
}

export interface RestoreResult {
  restoredWorkspaces: string[];
  /** Those that the backup is without, because they could not be copied. */
  missingWorkspaces: string[];
}

/**
 * Takes a safe online SQLite snapshot of the hub and every workspace into `data/backups/`. A
 * workspace that can't be read is left out and named. Without the hub itself, or room for all, no
 * snapshot is left behind.
 */
export function backUpAll({
  dataFolder,
  clock,
  keepDays = defaultKeepDays,
}: {
  dataFolder: string;
  clock: Clock;
  keepDays?: number | undefined;
}): BackupResult {
  const hubFile = join(dataFolder, 'hub.sqlite');
  if (!existsSync(hubFile)) {
    throw new Error(`No hub database found at ${hubFile}`);
  }

  const now = clock.now();
  const createdAt = now.toISOString();
  const stamp = createdAt.replaceAll(':', '-');
  const folder = join(dataFolder, 'backups', `${snapshotPrefix}${stamp}`);
  makePrivateFolder(folder);
  try {
    vacuumInto(hubFile, join(folder, 'hub.sqlite'));
    const { workspaces, failed } = copyWorkspaces(
      dataFolder,
      folder,
      workspacesOf(dataFolder, folder),
    );
    writeManifest(folder, createdAt, workspaces, failed);
    const pruned = pruneSnapshots({ dataFolder, now, keepDays, failed });
    return { folder, createdAt, workspaces, failed, pruned };
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
}

/** Tries again to copy what a snapshot is without, and adds it there. */
export function completeBackup({
  dataFolder,
  backup,
}: {
  dataFolder: string;
  backup: BackupEntry & { createdAt: string };
}): Pick<BackupResult, 'workspaces' | 'failed'> {
  const { folder, createdAt } = backup;
  const { workspaces: added, failed } = copyWorkspaces(dataFolder, folder, backup.failed);
  const workspaces = [...backup.workspaces, ...added].sort();
  if (added.length > 0) writeManifest(folder, createdAt, workspaces, failed);
  return { workspaces, failed };
}

/** Those that the copied hub knows, whose file may be gone, and any other with a file. */
function workspacesOf(dataFolder: string, snapshotFolder: string): string[] {
  const hub = new Database(join(snapshotFolder, 'hub.sqlite'), { readonly: true, strict: true });
  const ids = new Set<string>();
  try {
    using stmt = hub.prepare<{ id: string }, []>('SELECT id FROM workspaces');
    for (const { id } of stmt.all()) ids.add(id);
  } finally {
    hub.close();
  }
  const root = join(dataFolder, 'workspaces');
  if (existsSync(root)) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(workspaceFile(dataFolder, entry.name)))
        ids.add(entry.name);
    }
  }
  return [...ids].filter((id) => /^[a-z0-9]+$/.test(id)).sort();
}

function copyWorkspaces(
  dataFolder: string,
  snapshotFolder: string,
  ids: readonly string[],
): Pick<BackupResult, 'workspaces' | 'failed'> {
  const workspaces: string[] = [];
  const failed: FailedCopy[] = [];
  for (const id of ids) {
    const copy = workspaceFile(snapshotFolder, id);
    makePrivateFolder(dirname(copy));
    try {
      vacuumInto(workspaceFile(dataFolder, id), copy);
      workspaces.push(id);
    } catch (error) {
      rmSync(dirname(copy), { recursive: true, force: true });
      if (isDiskFull(error)) throw error;
      failed.push({ workspace: id, error });
    }
  }
  return { workspaces, failed };
}

const workspaceFile = (folder: string, id: string) =>
  join(folder, 'workspaces', id, 'workspace.sqlite');

function writeManifest(
  folder: string,
  createdAt: string,
  workspaces: string[],
  failed: readonly FailedCopy[],
): void {
  const manifest: BackupManifest = {
    version: 1,
    createdAt,
    workspaces,
    failed: failed.map(({ workspace }) => workspace),
    secretKeyExcluded: true,
  };
  const file = join(folder, 'manifest.json');
  writeFileSync(`${file}.new`, JSON.stringify(manifest, null, 2), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

/** Lists backup snapshots in `data/backups/`, newest first. */
export function listBackups(dataFolder: string): BackupEntry[] {
  const backupsFolder = join(dataFolder, 'backups');
  if (!existsSync(backupsFolder)) return [];
  return readdirSync(backupsFolder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(snapshotPrefix))
    .map((entry) => {
      const folder = join(backupsFolder, entry.name);
      const manifest = readManifest(folder);
      return {
        name: entry.name,
        folder,
        createdAt: manifest?.createdAt ?? null,
        workspaces: manifest?.workspaces ?? [],
        failed: manifest?.failed ?? [],
      };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

/**
 * Verifies every SQLite file in a snapshot and restores it into `dataFolder`. It is refused while a
 * hub runs, whose open connections would write over the restored files.
 */
export function restoreBackup({
  backupFolder,
  dataFolder,
}: {
  backupFolder: string;
  dataFolder: string;
}): RestoreResult {
  const backupHub = join(backupFolder, 'hub.sqlite');
  if (!existsSync(backupHub)) {
    throw new Error(`Backup is missing hub.sqlite in ${backupFolder}`);
  }
  verifySqlite(backupHub);

  const backupWorkspacesRoot = join(backupFolder, 'workspaces');
  const workspaceIds: string[] = [];
  if (existsSync(backupWorkspacesRoot)) {
    for (const entry of readdirSync(backupWorkspacesRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-z0-9]+$/.test(entry.name)) continue;
      const file = workspaceFile(backupFolder, entry.name);
      if (!existsSync(file)) continue;
      verifySqlite(file);
      workspaceIds.push(entry.name);
    }
  }
  workspaceIds.sort();

  const held = holdData(dataFolder, 0);
  try {
    replaceSqliteFile(backupHub, join(dataFolder, 'hub.sqlite'));
    for (const id of workspaceIds) {
      const destination = workspaceFile(dataFolder, id);
      makePrivateFolder(dirname(destination));
      replaceSqliteFile(workspaceFile(backupFolder, id), destination);
    }
  } finally {
    held.release();
  }

  return {
    restoredWorkspaces: workspaceIds,
    missingWorkspaces: readManifest(backupFolder)?.failed ?? [],
  };
}

function vacuumInto(sourceFile: string, destinationFile: string): void {
  const db = new Database(sourceFile, { create: false, readwrite: true, strict: true });
  try {
    db.run('PRAGMA busy_timeout = 5000');
    using stmt = db.prepare('VACUUM INTO ?');
    stmt.run(destinationFile);
  } finally {
    db.close();
  }
}

function verifySqlite(file: string): void {
  const problem = `${file} is damaged, so nothing was restored. Choose another backup.`;
  const db = new Database(file, { readonly: true, strict: true });
  try {
    using stmt = db.prepare<{ integrity_check: string }, []>('PRAGMA integrity_check');
    if (stmt.get()?.integrity_check !== 'ok') throw new Error(problem);
  } catch (error) {
    throw isDatabaseDamaged(error) ? new Error(problem, { cause: error }) : error;
  } finally {
    db.close();
  }
}

function replaceSqliteFile(source: string, destination: string): void {
  // Remove stale WAL/SHM sidecars so SQLite does not replay old frames over the restored file.
  rmSync(`${destination}-wal`, { force: true });
  rmSync(`${destination}-shm`, { force: true });
  // Copy to a sibling temp file and rename so the restore is atomic and uses a fresh inode.
  const staged = `${destination}.restoring`;
  copyFileSync(source, staged);
  chmodSync(staged, 0o600);
  renameSync(staged, destination);
}

function readManifest(folder: string): BackupManifest | null {
  const file = join(folder, 'manifest.json');
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as BackupManifest;
  } catch {
    return null;
  }
}

/** The last good copies of a workspace that can't be read now stay, however old they are. */
function pruneSnapshots({
  dataFolder,
  now,
  keepDays,
  failed,
}: {
  dataFolder: string;
  now: Date;
  keepDays: number;
  failed: readonly FailedCopy[];
}): string[] {
  if (keepDays <= 0) return [];
  const cutoffMs = now.getTime() - keepDays * dayMs;
  const pruned: string[] = [];
  for (const { name, folder } of listBackups(dataFolder)) {
    const timestamp = parseSnapshotTime(name);
    if (timestamp === null || timestamp >= cutoffMs) continue;
    if (failed.some(({ workspace }) => existsSync(workspaceFile(folder, workspace)))) continue;
    rmSync(folder, { recursive: true, force: true });
    pruned.push(name);
  }
  return pruned.sort();
}

function parseSnapshotTime(name: string): number | null {
  // snapshot-2026-01-05T09-00-00.000Z -> 2026-01-05T09:00:00.000Z
  const raw = name.slice(snapshotPrefix.length);
  const iso = raw.replace(/T(\d{2})-(\d{2})-(\d{2})/, 'T$1:$2:$3');
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? null : parsed;
}
