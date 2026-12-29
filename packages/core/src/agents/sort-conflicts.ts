import type { AgentChanges, ChangedFile } from '@eng/contracts';
import type { ConflictedFiles, UnknownConflicts } from '../ports/branches';
import type { ForgeFile } from '../ports/forge';
import type { GitResult } from '../ports/working-copies';

/** A file that an agent changed, or that it kept as it was although a merge would change it. */
export type WorkFile = Omit<ForgeFile, 'omitted'> & Pick<ChangedFile, 'omitted'>;

interface SortedFiles {
  files: WorkFile[];
  conflicts: NonNullable<AgentChanges['conflicts']>;
}

/** What had a conflict first, then what somebody changed beyond the merge, then what it brought. */
export function sortConflicts(
  files: WorkFile[],
  found: GitResult<ConflictedFiles>,
  device: string,
): SortedFiles {
  if (!found.ok || !found.value.ok) {
    const why = found.ok && !found.value.ok ? reasons[found.value.reason] : unread;
    return {
      files,
      conflicts: { problem: why.replace('DEVICE', device), files: [], clean: [] },
    };
  }
  const { conflicts, changed, missing } = found.value;
  const byPath = new Map<string, WorkFile>();
  for (const file of files) {
    if (file.status === 'renamed') byPath.set(file.oldPath, file);
  }
  for (const file of files) byPath.set(file.path, file);
  const fileAt = (path: string) => byPath.get(path) ?? unchanged(path, missing.includes(path));

  const left = new Map<WorkFile, boolean>();
  for (const conflict of conflicts) {
    const file = fileAt(conflict.path);
    left.set(file, conflict.left || left.get(file) === true);
  }
  const own = new Set(changed.map(fileAt).filter((file) => !left.has(file)));
  const clean = files.filter((file) => !left.has(file) && !own.has(file));
  return {
    files: [...[...left.keys()].sort(inOrder), ...[...own].sort(inOrder), ...clean],
    conflicts: {
      problem: null,
      files: [...left].map(([{ path }, isLeft]) => ({ path, left: isLeft })),
      clean: clean.map(({ path }) => path),
    },
  };
}

const inOrder = (a: WorkFile, b: WorkFile) => (a.path < b.path ? -1 : 1);

/** It is as it was before the merge, so the diff does not have it. */
const unchanged = (path: string, isMissing: boolean): WorkFile => ({
  ...{ path, oldPath: path, status: isMissing ? 'removed' : 'modified' },
  ...{ additions: 0, deletions: 0, oldMode: null, newMode: null },
  ...{ generated: false, patch: null, omitted: 'unchanged' },
});

const unread = 'Git on DEVICE could not tell which files had conflicts.';
const reasons: Record<UnknownConflicts, string> = {
  no_merge: 'Git finds no merge in this folder, so it can’t tell which files had conflicts.',
  rewritten:
    'The commits from before the merge are gone from the branch, so Git can’t tell which files had conflicts.',
  many_parents:
    'The merge joins more than two branches, so Git can’t tell which files had conflicts.',
  old_git: 'Git on DEVICE is too old to tell which files had conflicts. It needs 2.38 or newer.',
};
