import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Clock } from '@eng/core';
import { backUpAll, listBackups } from '@eng/db';
import type { Logger } from './logger';

const dayMs = 24 * 60 * 60 * 1000;

export interface BackupSchedulerOptions {
  dataFolder: string;
  clock: Clock;
  logger: Logger;
  intervalMs?: number | undefined;
}

/** Runs daily SQLite backups into `data/backups/`, never copying the secret key file. */
export function startBackupScheduler({
  dataFolder,
  clock,
  logger,
  intervalMs = dayMs,
}: BackupSchedulerOptions): { stop(): void } {
  function runIfDue(): void {
    if (!existsSync(join(dataFolder, 'hub.sqlite'))) return;
    try {
      const latest = listBackups(dataFolder)[0];
      if (latest?.createdAt) {
        const ageMs = clock.now().getTime() - Date.parse(latest.createdAt);
        if (!Number.isNaN(ageMs) && ageMs < intervalMs) return;
      }
      const result = backUpAll({ dataFolder, clock });
      logger.info(
        {
          folder: result.folder,
          workspaces: result.workspaces.length,
          pruned: result.pruned.length,
        },
        'daily backup completed',
      );
    } catch (error) {
      logger.error({ err: error }, 'daily backup failed');
    }
  }

  // Defer the initial check slightly so startup listening is never delayed by a backup.
  const initialDelayMs = Math.min(60_000, intervalMs);
  const initialTimer = setTimeout(runIfDue, initialDelayMs);
  initialTimer.unref();
  const timer = setInterval(runIfDue, intervalMs);
  timer.unref();
  return {
    stop() {
      clearTimeout(initialTimer);
      clearInterval(timer);
    },
  };
}
