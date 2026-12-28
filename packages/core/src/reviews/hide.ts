import type { Clock } from '../ports/clock';
import type { StoredChange } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';

/** Private to the hub. The forge is not told. */
export function hideChanges(
  workspace: WorkspaceContext,
  clock: Clock,
  ids: string[],
): Result<{ done: true }> {
  const at = clock.now().toISOString();
  return changeEach(workspace, ids, (change) => ({
    ...change,
    hidden: { at, requestedAt: change.listed.request?.at ?? null },
  }));
}

export function unhideChanges(workspace: WorkspaceContext, ids: string[]): Result<{ done: true }> {
  return changeEach(workspace, ids, (change) => ({ ...change, hidden: null }));
}

function changeEach(
  { changes, atomically }: WorkspaceContext,
  ids: string[],
  update: (change: StoredChange) => StoredChange,
): Result<{ done: true }> {
  const found = ids.flatMap((id) => changes.find(id) ?? []);
  if (found.length < ids.length) {
    return refused('not_found', 'Some of these changes do not exist in this workspace.');
  }
  atomically(() => {
    for (const change of found) changes.save(update(change));
  });
  return done({ done: true });
}
