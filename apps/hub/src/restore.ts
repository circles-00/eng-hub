import { resolve } from 'node:path';
import { listBackups, restoreBackup } from '@eng/db';
import { readConfig } from './config';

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

const result = restoreBackup({
  backupFolder: resolve(target),
  dataFolder,
});

process.stdout.write(
  `Restored hub and ${result.restoredWorkspaces.length} workspace(s) to ${dataFolder}\n` +
    'Ensure HUB_KEY_FILE points to the original key file so saved credentials remain readable.\n',
);
