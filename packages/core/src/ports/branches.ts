import type { MachineAccess } from './machine-access';
import type { GitResult } from './working-copies';

export interface WantedBranch {
  /** The user's own checkout. Its remote is `origin`. */
  checkout: string;
  branch: string;
  /** The branch that is to be merged into it. Null when nothing is, and then own commits may wait. */
  target: string | null;
  /** A commit that the remote's branch has to have. Without it, it is another branch. */
  headCommit: string;
  /** Full paths where somebody is at work. */
  inUse: readonly string[];
}

/** Why nobody can work on a branch now without losing something. */
export type BranchProblem =
  /** It is no name that git takes. */
  | { kind: 'bad_name'; branch: string }
  | { kind: 'not_on_remote'; branch: string }
  /** The remote has a branch of this name, without the wanted commit. */
  | { kind: 'other_branch' }
  /** The remote's branch already has all of the target. */
  | { kind: 'nothing_to_merge' }
  /** `user` is the position in `inUse`. */
  | { kind: 'in_use'; folder: string; user: number }
  /** A merge, a rebase or something like it is under way. */
  | { kind: 'unfinished'; folder: string }
  /** `files` are the first of `count`. */
  | { kind: 'uncommitted'; folder: string; count: number; files: string[] }
  /** Files that git ignores, where a merge would put others. `files` are the first of `count`. */
  | { kind: 'would_replace'; folder: string; count: number; files: string[] }
  /** Another branch is checked out there, or none. */
  | { kind: 'elsewhere'; folder: string }
  /** Git knows a worktree with it, and the folder is gone or no worktree any more. */
  | { kind: 'folder_gone'; folder: string }
  /** `behind` is 0 when the remote has nothing new. `folder` is null when it is checked out nowhere. */
  | { kind: 'not_pushed'; folder: string | null; ahead: number; behind: number };

export type FoundBranch =
  | {
      ok: true;
      /** Where it is checked out. Null when it needs a worktree. */
      folder: string | null;
      /** How many commits the remote has that are not here. */
      behind: number;
      /** How many commits here are not on the remote. Always 0 with a target. */
      ahead: number;
    }
  | { ok: false; problem: BranchProblem };

export type OpenedBranch =
  | {
      ok: true;
      folder: string;
      /** The worktree was made for this. */
      isNew: boolean;
      commit: string;
      /** Null without a target. */
      targetCommit: string | null;
    }
  | { ok: false; problem: BranchProblem };

export interface MergeState {
  /** The branch that is checked out. Null for none. */
  branch: string | null;
  /** The commit has all of the target. */
  isMerged: boolean;
  /** The commits from before the merge are still part of it. */
  keepsCommits: boolean;
  /** A merge, a rebase or something like it is under way. */
  isUnfinished: boolean;
  unmerged: string[];
  /** Files with conflict markers that neither side had. */
  withMarkers: string[];
  /** How many files have changes that are in no commit. */
  uncommitted: number;
  /** The remote had the commit when it was last asked. */
  isPushed: boolean;
  /** Git knows where to push the branch. */
  hasUpstream: boolean;
}

/**
 * - `no_merge`: nothing of the target was merged there, or not with a merge.
 * - `rewritten`: the commits from before the merge are gone from the branch.
 * - `old_git`: Git there can't do a merge again without touching files.
 */
export type UnknownConflicts = 'no_merge' | 'rewritten' | 'old_git';

/** How the files of a merge came about, by what Git says when it does the merge again. */
export type ConflictedFiles =
  | {
      ok: true;
      /** `left`: Git still calls it unmerged, or it has markers that neither side had. */
      conflicts: { path: string; left: boolean }[];
      /** Other files that are not as Git merged them, so somebody changed them. */
      changed: string[];
      /** Those of all these that are not there. */
      missing: string[];
    }
  | { ok: false; reason: UnknownConflicts };

/** Branches that others made, in the user's repositories. Nothing here ever pushes. */
export interface Branches {
  /** Fetches both branches, and changes nothing else. */
  find(machine: MachineAccess, wanted: WantedBranch): Promise<GitResult<FoundBranch>>;
  /**
   * Looks again, brings the branch up to date with its remote, and makes a worktree on it at
   * `place`, inside the hub's own folder, when it has none.
   */
  open(
    machine: MachineAccess,
    wanted: WantedBranch & { place: string },
  ): Promise<GitResult<OpenedBranch>>;
  /**
   * Whether somebody can go on in a folder that was opened before. What was done there since stands
   * in nobody's way. Null when nothing does.
   */
  check(
    machine: MachineAccess,
    wanted: Pick<WantedBranch, 'checkout' | 'branch' | 'inUse'> & { folder: string },
  ): Promise<GitResult<BranchProblem | null>>;
  /** How far the merge of `targetCommit` is that began at `base`. */
  readMerge(
    machine: MachineAccess,
    merge: { folder: string; branch: string; base: string; targetCommit: string },
  ): Promise<GitResult<MergeState>>;
  /**
   * Which files had conflicts in the merges since `base`, during and after them. `version` names
   * the files as they are, as `WorkingCopies.state` does. Only what is in `targetCommit`, or in the
   * remote's branch `target`, counts as merged. It changes no file, branch or index.
   */
  readConflicts(
    machine: MachineAccess,
    merge: {
      folder: string;
      base: string;
      version: string;
      targetCommit: string;
      /** Null when nobody knows any more. */
      target: string | null;
    },
  ): Promise<GitResult<ConflictedFiles>>;
}
