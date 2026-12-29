import { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { isDatabaseLocked, makePrivateFolder } from './open-database';

/** Longer than a hub that is being stopped takes to end. */
const patienceMs = 7_000;

export class DataInUse extends Error {
  constructor(dataFolder: string) {
    super(`A hub is running with the data in ${dataFolder}. Stop it first.`);
    this.name = 'DataInUse';
  }
}

/**
 * Keeps every other hub, and restoring, away from the data until `release` or the end of this
 * process, however it ends: the system gives up the lock, and the file that stays means nothing.
 */
export function holdData(dataFolder: string, waitMs = patienceMs): { release(): void } {
  makePrivateFolder(dataFolder);
  const lock = new Database(join(dataFolder, 'hub.lock'), { create: true, readwrite: true });
  try {
    lock.run(`PRAGMA busy_timeout = ${waitMs}`);
    lock.run('BEGIN EXCLUSIVE');
  } catch (error) {
    lock.close();
    throw isDatabaseLocked(error) ? new DataInUse(dataFolder) : error;
  }
  return { release: () => lock.close() };
}
