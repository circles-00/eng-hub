import type { WorkspaceContext } from './ports/workspace-context';

/** Keeps two requests from working on the same thing. After a crash nothing is under way. */
export function createOneAtATime() {
  const busy = new WeakMap<WorkspaceContext, Set<string>>();
  const isBusy = (workspace: WorkspaceContext, id: string) => busy.get(workspace)?.has(id) ?? false;

  return {
    isBusy,
    /** Returns what `otherwise` gives when someone else is at it. */
    async run<Value>(
      workspace: WorkspaceContext,
      id: string,
      work: () => Promise<Value>,
      otherwise: () => Value,
    ): Promise<Value> {
      if (isBusy(workspace, id)) return otherwise();
      const ids = busy.get(workspace) ?? new Set<string>();
      busy.set(workspace, ids.add(id));
      try {
        return await work();
      } finally {
        ids.delete(id);
      }
    },
  };
}
