import { afterEach, beforeEach, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Clock } from '@eng/core';
import { createFakeClock } from '@eng/testing';
import {
  backUpAll,
  completeBackup,
  DataInUse,
  holdData,
  listBackups,
  openHubDatabase,
  openWorkspaceDatabases,
  restoreBackup,
} from './index';

let folder: string;
const key = randomBytes(32);

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'eng-backup-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

test('backup -> corrupt/wipe -> restore recovers every hub and workspace row without copying the key', async () => {
  const clock = createFakeClock('2026-01-10T09:00:00.000Z');
  const dataFolder = join(folder, 'data');
  const keyFile = join(folder, 'hub.key');
  await writeFile(keyFile, key);

  const hub = openHubDatabase({ dataFolder, clock });
  hub.login.passwords.saveFirst('hashed-password');
  hub.workspaces.add({ id: 'work', name: 'Work', colour: 'cobalt', archived: false });
  hub.workspaces.add({ id: 'side', name: 'Side', colour: 'teal', archived: false });
  hub.sharedItems.save({
    id: 'shared-1',
    kind: 'rule',
    name: 'style',
    files: [{ path: 'SKILL.md', content: 'Keep it concise.', encoding: 'utf8' }],
    changedAt: '2026-01-10T09:00:00.000Z',
  });
  hub.runningTimer.set({ workspaceId: 'work', entryId: 'entry-1' });

  const workspaces = openWorkspaceDatabases({ dataFolder, key, clock });
  const work = workspaces.create('work');
  work.connections.add({
    id: 'conn-1',
    service: 'github',
    label: 'GitHub Work',
    address: null,
    email: null,
    lastCheck: null,
  });
  work.secrets.save('conn-1', 'ghp_super_secret_token');
  work.projects.save({
    id: 'proj-1',
    connectionId: 'conn-1',
    service: 'github',
    repository: 'acme/api',
    url: 'https://github.com/acme/api',
    baseBranch: 'main',
    jiraKeys: ['API'],
    checkouts: {},
  });
  work.reviewSettings.save({ id: 'settings', tool: 'claude', choices: {} });
  work.audit.record('workspace_created', 'Work');

  const side = workspaces.create('side');
  side.dayNotes.save({
    id: 'note-1',
    kind: 'blocker',
    text: 'Waiting on DNS',
    ticketKey: null,
    person: 'Ana',
    followUpDate: '2026-01-12',
    resolvedAt: null,
    createdAt: '2026-01-10T09:00:00.000Z',
  });

  // Back up while databases are open (live WAL mode).
  const snapshot = backUpAll({ dataFolder, clock });
  expect(snapshot.workspaces).toEqual(['side', 'work']);
  expect(existsSync(join(snapshot.folder, 'hub.sqlite'))).toBe(true);
  expect(existsSync(join(snapshot.folder, 'workspaces/work/workspace.sqlite'))).toBe(true);
  expect(existsSync(join(snapshot.folder, 'workspaces/side/workspace.sqlite'))).toBe(true);
  // Key file is never included in the backup.
  expect(await readdir(snapshot.folder)).not.toContain('hub.key');

  workspaces.close();
  hub.close();

  // Corrupt hub.sqlite and wipe one workspace completely.
  await writeFile(join(dataFolder, 'hub.sqlite'), 'not a sqlite database');
  await rm(join(dataFolder, 'workspaces/work'), { recursive: true, force: true });
  await writeFile(join(dataFolder, 'workspaces/side/workspace.sqlite'), 'corrupted');

  // Restore from the snapshot.
  await chmod(join(snapshot.folder, 'hub.sqlite'), 0o644);
  const restored = restoreBackup({ backupFolder: snapshot.folder, dataFolder });
  expect((await stat(join(dataFolder, 'hub.sqlite'))).mode & 0o777).toBe(0o600);
  expect(restored.restoredWorkspaces).toEqual(['side', 'work']);

  // Verify every hub and workspace row is intact, and secrets still decrypt with the original key.
  const restoredHub = openHubDatabase({ dataFolder, clock });
  const restoredWorkspaces = openWorkspaceDatabases({ dataFolder, key, clock });
  try {
    expect(restoredHub.login.passwords.read()).toBe('hashed-password');
    expect(restoredHub.workspaces.list()).toEqual([
      { id: 'work', name: 'Work', colour: 'cobalt', archived: false },
      { id: 'side', name: 'Side', colour: 'teal', archived: false },
    ]);
    expect(restoredHub.sharedItems.find('shared-1')?.name).toBe('style');
    expect(restoredHub.runningTimer.read()).toEqual({ workspaceId: 'work', entryId: 'entry-1' });

    const restoredWork = restoredWorkspaces.open('work');
    expect(restoredWork.connections.find('conn-1')?.label).toBe('GitHub Work');
    expect(restoredWork.secrets.read('conn-1')).toEqual({
      ok: true,
      secret: 'ghp_super_secret_token',
    });
    expect(restoredWork.projects.find('proj-1')?.repository).toBe('acme/api');
    expect(restoredWork.reviewSettings.find('settings')?.tool).toBe('claude');
    expect(restoredWork.audit.page({ size: 10 }).entries[0]?.action).toBe('workspace_created');

    const restoredSide = restoredWorkspaces.open('side');
    expect(restoredSide.dayNotes.find('note-1')?.text).toBe('Waiting on DNS');
  } finally {
    restoredWorkspaces.close();
    restoredHub.close();
  }
});

test('prunes snapshots older than keepDays while keeping recent ones', () => {
  const dataFolder = join(folder, 'data');
  const day1 = createFakeClock('2026-01-01T09:00:00.000Z');
  const hub = openHubDatabase({ dataFolder, clock: day1 });
  try {
    backUpAll({ dataFolder, clock: day1, keepDays: 7 });
    const day5 = createFakeClock('2026-01-05T09:00:00.000Z');
    backUpAll({ dataFolder, clock: day5, keepDays: 7 });
    const day10 = createFakeClock('2026-01-10T09:00:00.000Z');
    const latest = backUpAll({ dataFolder, clock: day10, keepDays: 7 });
    expect(latest.pruned).toEqual(['snapshot-2026-01-01T09-00-00.000Z']);
    expect(listBackups(dataFolder).map((entry) => entry.name)).toEqual([
      'snapshot-2026-01-10T09-00-00.000Z',
      'snapshot-2026-01-05T09-00-00.000Z',
    ]);
  } finally {
    hub.close();
  }
});

test('refuses to restore a corrupted backup without touching existing data', async () => {
  const dataFolder = join(folder, 'data');
  const clock = createFakeClock('2026-01-10T09:00:00.000Z');
  const hub = openHubDatabase({ dataFolder, clock });
  hub.login.passwords.saveFirst('intact');
  hub.close();

  const badBackup = join(folder, 'bad-backup');
  await writeFile(join(folder, 'bad-hub.sqlite'), 'corrupt');
  await rm(badBackup, { recursive: true, force: true });
  await Bun.write(join(badBackup, 'hub.sqlite'), 'not sqlite');

  expect(() => restoreBackup({ backupFolder: badBackup, dataFolder })).toThrow();

  const reopened = openHubDatabase({ dataFolder, clock });
  try {
    expect(reopened.login.passwords.read()).toBe('intact');
  } finally {
    reopened.close();
  }
});

/** Three workspaces, of which `lost` has no file and `torn` holds nonsense. */
async function withDamage(dataFolder: string, clock: Clock) {
  const hub = openHubDatabase({ dataFolder, clock });
  const workspaces = openWorkspaceDatabases({ dataFolder, key, clock });
  for (const id of ['lost', 'torn', 'work']) {
    hub.workspaces.add({ id, name: id, colour: 'cobalt', archived: false });
    workspaces.create(id);
  }
  workspaces.close();
  hub.close();
  const whole = backUpAll({ dataFolder, clock });
  const fileOf = (id: string) => join(dataFolder, 'workspaces', id, 'workspace.sqlite');
  await rm(fileOf('lost'));
  await writeFile(fileOf('torn'), 'not a database');
  return { whole, fileOf };
}

test('what can be read is backed up without the rest, which keeps its earlier backups', async () => {
  const dataFolder = join(folder, 'data');
  const { whole, fileOf } = await withDamage(
    dataFolder,
    createFakeClock('2026-01-01T09:00:00.000Z'),
  );
  expect(whole).toMatchObject({ workspaces: ['lost', 'torn', 'work'], failed: [] });

  // Long after the first one would have been removed.
  const later = backUpAll({ dataFolder, clock: createFakeClock('2026-03-01T09:00:00.000Z') });
  expect(later.workspaces).toEqual(['work']);
  expect(later.failed.map(({ workspace }) => workspace)).toEqual(['lost', 'torn']);
  expect(later.pruned).toEqual([]);
  const [last, first] = listBackups(dataFolder);
  expect(last).toMatchObject({ workspaces: ['work'], failed: ['lost', 'torn'] });
  expect(first?.folder).toBe(whole.folder);

  const elsewhere = join(folder, 'restored');
  expect(restoreBackup({ backupFolder: later.folder, dataFolder: elsewhere })).toEqual({
    restoredWorkspaces: ['work'],
    missingWorkspaces: ['lost', 'torn'],
  });
  const restored = openWorkspaceDatabases({
    dataFolder: elsewhere,
    key,
    clock: createFakeClock('2026-03-01T09:00:00.000Z'),
  });
  expect(restored.open('work').projects.list()).toEqual([]);
  restored.close();

  // Once one can be read again, it joins the backup that was without it.
  await copyFile(join(whole.folder, 'workspaces/torn/workspace.sqlite'), fileOf('torn'));
  if (!last?.createdAt) throw new Error('It has no time');
  const backup = { ...last, createdAt: last.createdAt };
  expect(completeBackup({ dataFolder, backup })).toMatchObject({
    workspaces: ['torn', 'work'],
    failed: [{ workspace: 'lost' }],
  });
  expect(listBackups(dataFolder)).toMatchObject([
    { workspaces: ['torn', 'work'], failed: ['lost'], createdAt: last.createdAt },
    { workspaces: ['lost', 'torn', 'work'] },
  ]);
});

test('a backup without the hub itself leaves nothing half done', async () => {
  const dataFolder = join(folder, 'data');
  await mkdir(dataFolder);
  await writeFile(join(dataFolder, 'hub.sqlite'), 'not a database');
  const clock = createFakeClock('2026-01-01T09:00:00.000Z');
  expect(() => backUpAll({ dataFolder, clock })).toThrow();
  expect(listBackups(dataFolder)).toEqual([]);
});

test('nothing is restored while a hub holds the data', async () => {
  const dataFolder = join(folder, 'data');
  const clock = createFakeClock('2026-01-01T09:00:00.000Z');
  const { whole } = await withDamage(dataFolder, clock);
  const held = holdData(dataFolder);
  const restore = () => restoreBackup({ backupFolder: whole.folder, dataFolder });
  expect(restore).toThrow(DataInUse);
  held.release();
  expect(restore().restoredWorkspaces).toEqual(['lost', 'torn', 'work']);
});
