import { createHash } from 'node:crypto';
import { parseHunks } from '@eng/diff';
import type { ForgeFile } from '../ports/forge';
import type { StoredChange, StoredDiff } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';

export function diffId(changeId: string, commit: string): string {
  return `${changeId}:${commit}`;
}

export function findDiff({ diffs }: WorkspaceContext, changeId: string, commit: string) {
  return diffs.find(diffId(changeId, commit));
}

/** The diff the user saw when they last looked, when it is another one than this. */
export function findLookedDiff(
  workspace: WorkspaceContext,
  { id, looked }: StoredChange,
  commit: string,
): StoredDiff | undefined {
  if (!looked || looked.commit === commit) return undefined;
  return findDiff(workspace, id, looked.commit);
}

/** Only the current diff, and the one to compare it with, are worth their space. */
export function forgetOldDiffs(
  { diffs }: WorkspaceContext,
  changeId: string,
  commits: (string | undefined)[],
): void {
  const wanted = new Set(commits.map((commit) => commit && diffId(changeId, commit)));
  for (const { id } of diffs.listFor(changeId)) if (!wanted.has(id)) diffs.remove(id);
}

/**
 * The same as long as the file is changed in the same way, even if the code around it moved. Of
 * files that the forge leaves out, their content decides, or the commit when that isn't known.
 */
export function fingerprintOf(file: ForgeFile, commit: string): string {
  const hasContent = file.omitted !== null && file.status !== 'removed';
  const lines =
    file.patch === null
      ? hasContent && (file.blob ?? commit)
      : parseHunks(file.patch).map(({ lines }) => lines.map(({ kind, text }) => [kind, text]));
  const { oldPath, status, oldMode, newMode } = file;
  return createHash('sha256')
    .update(JSON.stringify([oldPath, status, oldMode, newMode, lines]))
    .digest('hex');
}
