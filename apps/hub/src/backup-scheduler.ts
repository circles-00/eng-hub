import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Clock } from '@eng/core';
import { type BackupEntry, backUpAll, completeBackup, isDiskFull, listBackups } from '@eng/db';
import type { Logger } from './logger';

const minuteMs = 60_000;
const dayMs = 24 * 60 * minuteMs;
const retryMs = 60 * minuteMs;

export interface BackupSchedulerOptions {
  dataFolder: string;
  clock: Clock;
  logger: Logger;
}

type FinishedBackup = BackupEntry & { createdAt: string };

/**
 * Backs up into `data/backups/` once a day. What fails is tried again every hour: a whole backup
 * leaves nothing behind when it fails, and a workspace that is missing is added to the last one.
 */
export function startBackupScheduler({ dataFolder, clock, logger }: BackupSchedulerOptions) {
  let failure: { at: number; isDiskFull: boolean } | undefined;
  let retriedAt = Number.NEGATIVE_INFINITY;
  let logged = '';

  const latest = () =>
    listBackups(dataFolder).find((each): each is FinishedBackup => each.createdAt !== null);

  function backUp(): void {
    if (!existsSync(join(dataFolder, 'hub.sqlite'))) return;
    const now = clock.now().getTime();
    const last = latest();
    const isDue = !last || now - Date.parse(last.createdAt) >= dayMs;
    if (!isDue && last.failed.length === 0) return;
    if (now - retriedAt < retryMs) return;
    const { workspaces, failed } = isDue
      ? backUpAll({ dataFolder, clock })
      : completeBackup({ dataFolder, backup: last });
    failure = undefined;
    if (failed.length === 0) {
      logOnce('info', { workspaces: workspaces.length }, 'daily backup completed');
      return;
    }
    retriedAt = now;
    const without = failed.map(({ workspace }) => workspace);
    logOnce('error', { err: failed[0]?.error, without }, 'daily backup is not complete');
  }

  function check(): void {
    try {
      backUp();
    } catch (error) {
      const at = clock.now().getTime();
      retriedAt = at;
      failure = { at, isDiskFull: isDiskFull(error) };
      logOnce('error', { err: error }, 'daily backup failed');
    }
  }

  /** A problem that stays is in the log once a day, and not every hour. */
  function logOnce(level: 'info' | 'error', details: object, message: string): void {
    const line = `${clock.now().toISOString().slice(0, 10)} ${message}`;
    if (level === 'error' && line === logged) return;
    logged = line;
    logger[level](details, message);
  }

  // The hub answers first.
  const first = setTimeout(check, minuteMs);
  first.unref();
  const timer = setInterval(check, minuteMs);
  timer.unref();
  return {
    /** What is wrong with the backups now, also of one that was made by hand. */
    problem(): { kind: 'failed'; isDiskFull: boolean } | { kind: 'without'; ids: string[] } | null {
      const last = latest();
      if (failure && !(last && Date.parse(last.createdAt) > failure.at)) {
        return { kind: 'failed', isDiskFull: failure.isDiskFull };
      }
      return last && last.failed.length > 0 ? { kind: 'without', ids: last.failed } : null;
    },
    stop() {
      clearTimeout(first);
      clearInterval(timer);
    },
  };
}

export type BackupProblem = ReturnType<ReturnType<typeof startBackupScheduler>['problem']>;
