import type { Branches, BranchProblem, ConflictedFiles, GitResult, MergeState } from '@eng/core';

const targetCommit = 'c'.repeat(40);

const notBegun = (branch: string): MergeState => ({
  branch,
  isMerged: false,
  keepsCommits: true,
  isUnfinished: false,
  unmerged: [],
  withMarkers: [],
  uncommitted: 0,
  isPushed: true,
  hasUpstream: true,
});

/** Branches that can be worked on until a test says otherwise. */
export function createFakeBranches(
  answer: <Value>(read: () => Value) => GitResult<Value>,
  makeWorktree: (place: string, branch: string) => string,
  uncommittedIn: (folder: string) => string[],
) {
  /** By the name of the branch: where it is checked out. */
  const folders = new Map<string, string>();
  let problem: BranchProblem | undefined;
  let ahead = 0;
  let state: Partial<MergeState> = {};
  let conflicted: ConflictedFiles = { ok: false, reason: 'no_merge' };

  const problemIn = (folder: string, inUse: readonly string[]): BranchProblem | undefined => {
    const user = inUse.indexOf(folder);
    return problem ?? (user >= 0 ? { kind: 'in_use', folder, user } : undefined);
  };

  const findProblem = (branch: string, inUse: readonly string[]): BranchProblem | undefined => {
    const folder = folders.get(branch);
    if (!folder) return problem;
    const files = uncommittedIn(folder);
    const uncommitted: BranchProblem | undefined =
      files.length > 0
        ? { kind: 'uncommitted', folder, count: files.length, files: files.slice(0, 5) }
        : undefined;
    return problemIn(folder, inUse) ?? uncommitted;
  };

  const branches: Branches = {
    find: async (_, { branch, target, inUse }) =>
      answer(() => {
        const found = findProblem(branch, inUse);
        return found
          ? { ok: false, problem: found }
          : { ok: true, folder: folders.get(branch) ?? null, behind: 0, ahead: target ? 0 : ahead };
      }),
    open: async (_, { branch, target, headCommit, place, inUse }) =>
      answer(() => {
        const found = findProblem(branch, inUse);
        if (found) return { ok: false, problem: found };
        const known = folders.get(branch);
        const folder = known ?? makeWorktree(place, branch);
        folders.set(branch, folder);
        return {
          ok: true,
          folder,
          isNew: !known,
          commit: headCommit,
          targetCommit: target && targetCommit,
        };
      }),
    check: async (_, { folder, branch, inUse }) =>
      answer(
        () =>
          problemIn(folder, inUse) ??
          (folders.get(branch) === folder ? null : { kind: 'elsewhere', folder }),
      ),
    readMerge: async (_, { branch }) => answer(() => ({ ...notBegun(branch), ...state })),
    readConflicts: async () => answer(() => structuredClone(conflicted)),
  };

  return {
    branches,
    folders,
    /** Keeps everybody off all branches, until it is called without one. */
    block(reason?: BranchProblem) {
      problem = reason;
    },
    /** So many commits of the user are only there. */
    setAhead(count: number) {
      ahead = count;
    },
    /** What is different from a merge that is done and not pushed. */
    setMerge(changes: Partial<MergeState>) {
      state = { isMerged: true, isPushed: false, ...changes };
    },
    setConflicts(files: ConflictedFiles) {
      conflicted = files;
    },
  };
}
