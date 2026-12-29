import type { MachineAccess, MachineProblem } from './machine-access';

/** `git`: Git refused, and the message says why. */
export type GitProblem =
  { kind: 'machine'; problem: MachineProblem } | { kind: 'git'; message: string };

export type GitResult<Value> = { ok: true; value: Value } | { ok: false; problem: GitProblem };

export interface Worktree {
  /** The user's own checkout, as a full path. */
  checkout: string;
  /** Its full path. */
  folder: string;
  branch: string;
  /** The branch was not made for this worktree, so it stays when the worktree goes. */
  keepsBranch: boolean;
}

export interface WorktreeStart {
  branch: string;
  commit: string | null;
  /** Of the pull or merge request that the commit is from, which can be in a fork. */
  number?: number;
}

export interface CommitLine {
  id: string;
  title: string;
}

/** What only exists in a worktree. */
export interface WorktreeLoss {
  uncommitted: string[];
  ignored: string[];
  commits: CommitLine[];
  complete: boolean;
  /** Where its branch and its folder are now. Null for what is gone. */
  branchCommit: string | null;
  headCommit: string | null;
}

export interface WorkState {
  /** Names all files as they are now, committed or not. It can be read later, and never changes. */
  version: string;
  /** What it is compared with. */
  base: string;
  headCommit: string;
  commits: CommitLine[];
  uncommitted: boolean;
}

/** The user's repositories on machines, and the worktrees that the hub makes from them. */
export interface WorkingCopies {
  /**
   * Makes a branch and a folder for it. It starts from the commit or, without one, from the newest
   * state of the base branch. `stale`: that could not be fetched, so an older one was used.
   */
  add(
    machine: MachineAccess,
    wanted: {
      checkout: string;
      /** Inside the hub's own folder on the machine. */
      place: string;
      branch: string;
      from: WorktreeStart;
    },
  ): Promise<GitResult<{ folder: string; commit: string; stale: boolean }>>;
  /**
   * What a folder is, however its path is written. `checkout` is the one of those given that it is
   * or is inside of, as it was given.
   */
  locate(
    machine: MachineAccess,
    folder: string,
    checkouts: string[],
  ): Promise<GitResult<{ isRepository: boolean; checkout: string | null }>>;
  /** The commit that a folder is at. */
  head(machine: MachineAccess, folder: string): Promise<GitResult<string>>;
  loss(machine: MachineAccess, worktree: Worktree): Promise<GitResult<WorktreeLoss>>;
  /** Removes the folder, and the branch if it is still at `branchCommit` and not to be kept. */
  remove(
    machine: MachineAccess,
    worktree: Worktree,
    branchCommit: string | null,
  ): Promise<GitResult<void>>;
  /** All that was done in a folder since a commit. It changes no file, branch or index. */
  state(machine: MachineAccess, folder: string, since: string): Promise<GitResult<WorkState>>;
  /** Output of `git diff` between two states. */
  diff(
    machine: MachineAccess,
    folder: string,
    from: string,
    to: string,
  ): Promise<GitResult<string>>;
  readFile(
    machine: MachineAccess,
    folder: string,
    version: string,
    path: string,
  ): Promise<GitResult<string>>;
}
