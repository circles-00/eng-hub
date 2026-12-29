import { isDatabaseDamaged, isDatabaseLocked, isDiskFull } from '@eng/db';

/** Does the work of a command, and says in words why it failed. */
export function runCommand(work: () => void): void {
  try {
    work();
  } catch (error) {
    process.stderr.write(`${whyItFailed(error)}\n`);
    process.exitCode = 1;
  }
}

export function whyItFailed(error: unknown): string {
  if (isDiskFull(error)) return 'The disk is full. Make room on it and try again.';
  if (isDatabaseLocked(error))
    return 'Another program is using the database. Close it there first.';
  // One that says more in its own words has the reason of SQLite as its cause.
  if (isDatabaseDamaged(error) && !(error instanceof Error && error.cause)) {
    return 'The database is damaged.';
  }
  return error instanceof Error ? error.message : String(error);
}
