import { z } from 'zod';
import type { RouteContract } from './route';

const backupProblemSchema = z.discriminatedUnion('kind', [
  /** There is no new backup at all. */
  z.object({ kind: z.literal('failed'), isDiskFull: z.boolean() }),
  /** The last one is without these workspaces, given by name, as they could not be read. */
  z.object({ kind: z.literal('without'), workspaces: z.array(z.string()) }),
]);

/** What is wrong with the daily backups of the whole hub now. Null when nothing is. */
export const readBackupProblemRoute = {
  method: 'GET',
  path: '/api/backup-problem',
  response: z.object({ problem: backupProblemSchema.nullable() }),
} as const satisfies RouteContract;
