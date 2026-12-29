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
import { join } from 'node:path';
import type { Clock } from '@eng/core';
import { makePrivateFolder } from './open-database';

const snapshotPrefix = 'snapshot-';
const defaultKeepDays = 14;
const dayMs = 24 * 60 * 60 * 1000;

export interface BackupManifest {
  version: 1;
  createdAt: string;
  workspaces: string[];
  /** Secrets are encrypted with HUB_KEY_FILE outside the data folder; backups never include it. */
  secretKeyExcluded: true;
}

export interface BackupResult {
  folder: string;
  createdAt: string;
  workspaces: string[];
  pruned: string[];
}

export interface BackupEntry {
  name: string;
  folder: string;
  createdAt: string | null;
  workspaces: string[];
}

export interface RestoreResult {
  restoredWorkspaces: string[];
}

/** Takes a safe online SQLite snapshot of the hub and every workspace into `data/backups/`. */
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
  const backupsFolder = join(dataFolder, 'backups');
  const snapshotFolder = join(backupsFolder, `${snapshotPrefix}${stamp}`);
  makePrivateFolder(snapshotFolder);

  vacuumInto(hubFile, join(snapshotFolder, 'hub.sqlite'));

  const workspaces: string[] = [];
  const workspacesRoot = join(dataFolder, 'workspaces');
  if (existsSync(workspacesRoot)) {
    for (const entry of readdirSync(workspacesRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-z0-9]+$/.test(entry.name)) continue;
      const source = join(workspacesRoot, entry.name, 'workspace.sqlite');
      if (!existsSync(source)) continue;
      const destFolder = join(snapshotFolder, 'workspaces', entry.name);
      makePrivateFolder(destFolder);
      vacuumInto(source, join(destFolder, 'workspace.sqlite'));
      workspaces.push(entry.name);
    }
  }
  workspaces.sort();

  const manifest: BackupManifest = {
    version: 1,
    createdAt,
    workspaces,
    secretKeyExcluded: true,
  };
  writeFileSync(join(snapshotFolder, 'manifest.json'), JSON.stringify(manifest, null, 2), {
    mode: 0o600,
  });

  const pruned = pruneSnapshots(backupsFolder, now, keepDays, `${snapshotPrefix}${stamp}`);
  return { folder: snapshotFolder, createdAt, workspaces, pruned };
}

/** Lists daily backup snapshots in `data/backups/`, newest first. */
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
      };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

/**
 * Verifies every SQLite file in a snapshot and restores it into `dataFolder`.
 * Stop the hub before restoring so no open connection overwrites the restored files.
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
      const file = join(backupWorkspacesRoot, entry.name, 'workspace.sqlite');
      if (!existsSync(file)) continue;
      verifySqlite(file);
      workspaceIds.push(entry.name);
    }
  }
  workspaceIds.sort();

  makePrivateFolder(dataFolder);
  replaceSqliteFile(backupHub, join(dataFolder, 'hub.sqlite'));

  for (const id of workspaceIds) {
    const destFolder = join(dataFolder, 'workspaces', id);
    makePrivateFolder(destFolder);
    replaceSqliteFile(
      join(backupWorkspacesRoot, id, 'workspace.sqlite'),
      join(destFolder, 'workspace.sqlite'),
    );
  }

  return { restoredWorkspaces: workspaceIds };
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
  const db = new Database(file, { readonly: true, strict: true });
  try {
    using stmt = db.prepare<{ integrity_check: string }, []>('PRAGMA integrity_check');
    const row = stmt.get();
    if (row?.integrity_check !== 'ok') {
      throw new Error(`SQLite integrity check failed for ${file}`);
    }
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

function pruneSnapshots(
  backupsFolder: string,
  now: Date,
  keepDays: number,
  currentName: string,
): string[] {
  if (keepDays <= 0) return [];
  const cutoffMs = now.getTime() - keepDays * dayMs;
  const pruned: string[] = [];
  for (const entry of readdirSync(backupsFolder, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(snapshotPrefix)) continue;
    if (entry.name === currentName) continue;
    const timestamp = parseSnapshotTime(entry.name);
    if (timestamp !== null && timestamp < cutoffMs) {
      rmSync(join(backupsFolder, entry.name), { recursive: true, force: true });
      pruned.push(entry.name);
    }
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
