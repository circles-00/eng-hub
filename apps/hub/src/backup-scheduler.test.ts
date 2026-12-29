import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listBackups, openHubDatabase, openWorkspaceDatabases } from '@eng/db';
import pino from 'pino';
import { startBackupScheduler } from './backup-scheduler';

const hourMs = 60 * 60_000;
const clock = { now: () => new Date() };
let dataFolder: string;
let lines: { msg: string }[];
let backups: ReturnType<typeof startBackupScheduler>;

beforeEach(async () => {
  dataFolder = await mkdtemp(join(tmpdir(), 'eng-daily-'));
  jest.useFakeTimers({ now: Date.parse('2026-12-01T00:00:30.000Z') });
  const hub = openHubDatabase({ dataFolder, clock });
  hub.workspaces.add({ id: 'work', name: 'Work', colour: 'cobalt', archived: false });
  hub.close();
  const workspaces = openWorkspaceDatabases({ dataFolder, key: new Uint8Array(32), clock });
  workspaces.create('work');
  workspaces.close();
  lines = [];
  const logger = pino({}, { write: (line) => lines.push(JSON.parse(line)) });
  backups = startBackupScheduler({ dataFolder, clock, logger });
});

afterEach(async () => {
  backups.stop();
  jest.useRealTimers();
  await rm(dataFolder, { recursive: true });
});

const messages = () => lines.map(({ msg }) => msg);

test('there is a backup for every day', () => {
  jest.advanceTimersByTime(8 * 24 * hourMs);
  const days = listBackups(dataFolder).map(({ createdAt }) => createdAt?.slice(0, 10));
  expect(days).toEqual([8, 7, 6, 5, 4, 3, 2, 1].map((day) => `2026-12-0${day}`));
  expect(backups.problem()).toBeNull();
});

test('one that failed is tried again each hour, and told once a day', async () => {
  const file = join(dataFolder, 'hub.sqlite');
  const whole = await Bun.file(file).bytes();
  await writeFile(file, 'not a database');
  jest.advanceTimersByTime(23 * hourMs);
  expect(messages()).toEqual(['daily backup failed']);
  expect(listBackups(dataFolder)).toEqual([]);
  expect(backups.problem()).toEqual({ kind: 'failed', isDiskFull: false });
  await writeFile(file, whole);
  jest.advanceTimersByTime(hourMs);
  expect(messages()).toEqual(['daily backup failed', 'daily backup completed']);
  expect(backups.problem()).toBeNull();
});

test('a workspace that could not be read joins the backup of that day once it can', async () => {
  const file = join(dataFolder, 'workspaces/work/workspace.sqlite');
  const whole = await Bun.file(file).bytes();
  await writeFile(file, 'not a database');
  jest.advanceTimersByTime(5 * hourMs);
  expect(messages()).toEqual(['daily backup is not complete']);
  expect(backups.problem()).toEqual({ kind: 'without', ids: ['work'] });
  await writeFile(file, whole);
  jest.advanceTimersByTime(hourMs);
  expect(listBackups(dataFolder)).toMatchObject([{ workspaces: ['work'], failed: [] }]);
  expect(backups.problem()).toBeNull();
});
