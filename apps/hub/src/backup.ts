import { backUpAll } from '@eng/db';
import { runCommand, whyItFailed } from './command';
import { readConfig } from './config';

// Whatever the hub writes is for this Linux user only.
process.umask(0o077);

const parsed = readConfig(process.env);
if (!parsed.ok) {
  process.stderr.write(`Invalid configuration:\n${parsed.problems.join('\n')}\n`);
  process.exit(1);
}
const { dataFolder } = parsed.config;

runCommand(() => {
  const { folder, workspaces, failed, pruned } = backUpAll({
    dataFolder,
    clock: { now: () => new Date() },
  });
  const lines = [
    `Backup written to ${folder}`,
    `Workspaces backed up: ${workspaces.length}`,
    ...(pruned.length > 0 ? [`Pruned old backups: ${pruned.length}`] : []),
    'Note: HUB_KEY_FILE is stored separately and is not included in backups.',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
  if (failed.length === 0) return;
  const reasons = failed.map(
    ({ workspace, error }) => `  ${dataFolder}/workspaces/${workspace}: ${whyItFailed(error)}`,
  );
  process.stderr.write(
    `These could not be read, so the backup is without them. Their earlier backups are kept.\n${reasons.join('\n')}\n`,
  );
  process.exitCode = 1;
});
