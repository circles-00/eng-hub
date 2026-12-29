import { resolve } from 'node:path';
import { listBackups, restoreBackup } from '@eng/db';
import { runCommand } from './command';
import { readConfig } from './config';

// Whatever the hub writes is for this Linux user only.
process.umask(0o077);

const parsed = readConfig(process.env);
if (!parsed.ok) {
  process.stderr.write(`Invalid configuration:\n${parsed.problems.join('\n')}\n`);
  process.exit(1);
}

const { dataFolder } = parsed.config;
const target = process.argv[2];

if (!target) {
  const backups = listBackups(dataFolder);
  const lines = [
    'Usage: bun run restore <backup-folder>',
    ...(backups.length > 0
      ? [
          'Available backups:',
          ...backups.map((b) => `  ${b.folder} (${b.workspaces.length} workspaces)`),
        ]
      : []),
  ];
  process.stderr.write(`${lines.join('\n')}\n`);
  process.exit(1);
}

runCommand(() => {
  const { restoredWorkspaces, missingWorkspaces } = restoreBackup({
    backupFolder: resolve(target),
    dataFolder,
  });
  const lines = [
    `Restored hub and ${restoredWorkspaces.length} workspace(s) to ${dataFolder}`,
    ...missingWorkspaces.map(
      (id) =>
        `Not in this backup, so left as it was: workspaces/${id}. An earlier backup may have it.`,
    ),
    'Ensure HUB_KEY_FILE points to the original key file so saved credentials remain readable.',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
});
