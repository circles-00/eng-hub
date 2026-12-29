import { readBackupProblemRoute } from '@eng/contracts';
import { Notice } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { hubQuery } from '../hub/queries';

const lookEveryMs = 5 * 60_000;

/** Says when the hub can't make its daily backup, or not of every workspace. */
export function BackupNotice() {
  const { data } = useQuery({
    ...hubQuery(readBackupProblemRoute, {}),
    refetchInterval: lookEveryMs,
  });
  const problem = data?.problem;
  if (!problem) return null;
  if (problem.kind === 'failed') {
    return (
      <Notice kind="warning" title="The daily backup failed">
        {problem.isDiskFull
          ? 'The disk of the hub’s computer is full. Make room there. '
          : 'The log of the hub says why. '}
        The hub tries again every hour. Earlier backups are kept.
      </Notice>
    );
  }
  const { workspaces } = problem;
  const names = new Intl.ListFormat('en').format(workspaces.map((name) => `“${name}”`));
  const them = workspaces.length === 1 ? 'it' : 'them';
  return (
    <Notice kind="warning" title={`The last backup is without ${names}`}>
      The hub could not read {them}, and tries again every hour. Earlier backups of {them} are kept.
      “Backups and moving” in the guide says how to put one back.
    </Notice>
  );
}
