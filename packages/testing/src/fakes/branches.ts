import type { Branches, BranchProblem, GitResult, MergeState } from '@eng/core';

const targetCommit = 'c'.repeat(40);

const solved = (branch: string): MergeState => ({
  branch,
  isMerged: true,
  keepsCommits: true,
  isUnfinished: false,
  unmerged: [],
  withMarkers: [],
  uncommitted: 0,
  isPushed: false,
});

/** Branches that can be worked on until a test says otherwise. */
export function createFakeBranches(
  answer: <Value>(read: () => Value) => GitResult<Value>,
  makeWorktree: (place: string, branch: string) => string,
) {
  /** By the name of the branch: where it is checked out. */
  const folders = new Map<string, string>();
  let problem: BranchProblem | undefined;
  let state: Partial<MergeState> = {};

  /** As git does, a worktree is told by the folder that somebody works in. */
  const findProblem = (branch: string, inUse: readonly string[]): BranchProblem | undefined => {
    const folder = folders.get(branch);
    const user = inUse.indexOf(folder ?? '');
    return problem ?? (folder && user >= 0 ? { kind: 'in_use', folder, user } : undefined);
  };

  const branches: Branches = {
    find: async (_, { branch, inUse }) =>
      answer(() => {
        const found = findProblem(branch, inUse);
        return found
          ? { ok: false, problem: found }
          : { ok: true, folder: folders.get(branch) ?? null, behind: 0 };
      }),
    open: async (_, { branch, headCommit, place, inUse }) =>
      answer(() => {
        const found = findProblem(branch, inUse);
        if (found) return { ok: false, problem: found };
        const known = folders.get(branch);
        const folder = known ?? makeWorktree(place, branch);
        return { ok: true, folder, isNew: !known, commit: headCommit, targetCommit };
      }),
    readMerge: async (_, { branch }) => answer(() => ({ ...solved(branch), ...state })),
  };

  return {
    branches,
    folders,
    /** Keeps everybody off all branches, until it is called without one. */
    block(reason?: BranchProblem) {
      problem = reason;
    },
    /** What is different from a merge that is done and not pushed. */
    setMerge(changes: Partial<MergeState>) {
      state = changes;
    },
  };
}
