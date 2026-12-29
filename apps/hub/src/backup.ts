import { backUpAll } from '@eng/db';
import { readConfig } from './config';

// Whatever the hub writes is for this Linux user only.
process.umask(0o077);

const parsed = readConfig(process.env);
if (!parsed.ok) {
  process.stderr.write(`Invalid configuration:\n${parsed.problems.join('\n')}\n`);
  process.exit(1);
}

const result = backUpAll({
  dataFolder: parsed.config.dataFolder,
  clock: { now: () => new Date() },
});

const lines = [
  `Backup written to ${result.folder}`,
  `Workspaces backed up: ${result.workspaces.length}`,
  ...(result.pruned.length > 0 ? [`Pruned old backups: ${result.pruned.length}`] : []),
  'Note: HUB_KEY_FILE is stored separately and is not included in backups.',
];
process.stdout.write(`${lines.join('\n')}\n`);
