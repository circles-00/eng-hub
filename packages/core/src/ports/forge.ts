import type { ForgeName, Place, Verdict } from '@eng/contracts';
import type { Side } from '@eng/diff';

// GitHub and GitLab behind one interface. Times are ISO 8601 in UTC.

export interface ForgeProblem {
  kind: /** The token is wrong, expired or revoked. */
    | 'token_refused'
    /** The token works, but does not allow this. */
    | 'not_allowed'
    | 'not_found'
    | 'rate_limited'
    /** No answer, or none that says whether the request was carried out. */
    | 'unreachable'
    /** The forge understood the request and refused it. */
    | 'refused'
    /** The answer is not what the forge's documentation describes. */
    | 'unexpected';
  message: string;
  /** For `rate_limited`: when to try again. */
  retryAt?: string;
}

export type ForgeResult<Value> = { ok: true; value: Value } | { ok: false; problem: ForgeProblem };

export interface ChangeRef {
  /** Such as `acme/web`, or `acme/apps/web` on GitLab. */
  repository: string;
  number: number;
}

export interface ForgeRepository {
  repository: string;
  url: string;
  defaultBranch: string;
}

export interface ForgeChange extends ChangeRef {
  title: string;
  author: string;
  url: string;
  createdAt: string;
  updatedAt: string;
  draft: boolean;
  sourceBranch: string;
  targetBranch: string;
  headCommit: string;
  /** The source branch is in another repository. */
  fromFork: boolean;
  /** Null when the forge has not counted them. */
  size: { files: number; additions: number; deletions: number } | null;
  /** `unknown` when the token may not read them. */
  checks: 'passed' | 'failed' | 'running' | 'none' | 'unknown';
  /** Null when the forge has not worked it out yet. */
  conflicts: boolean | null;
  /** Reviewers whose request for changes still stands. */
  changesRequested: { by: string; askedAgain: boolean }[];
  /** Reviewers whose approval still stands, and whether no more are needed. */
  approvals: { by: string[]; enough: boolean };
  mine: boolean;
  /** Set while the user's review is being asked for. */
  request: { at: string; groups: string[] } | null;
  /** The user's last submitted review. The commit is null when the forge doesn't tell. */
  reviewed: { commit: string | null } | null;
}

export interface ForgeChangeDetail extends ForgeChange {
  description: string;
  open: boolean;
  /** Where the source branch left the target branch. */
  baseCommit: string;
  /** Head of the target branch when the forge made this diff. */
  startCommit: string;
}

export interface ForgeFile {
  path: string;
  oldPath: string;
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied';
  additions: number;
  deletions: number;
  oldMode: string | null;
  newMode: string | null;
  generated: boolean;
  /** The hunks. Null when the forge leaves them out, for the reason in `omitted`. */
  patch: string | null;
  omitted: 'binary' | 'too_large' | null;
  /**
   * What Git calls the content of an omitted file, which is the same as long as the content is.
   * Missing when the forge doesn't say, and in diffs that were saved before it was asked.
   */
  blob?: string;
}

export interface ForgeDiff {
  files: ForgeFile[];
  /** False when the forge shows only some of the files of a very large change. */
  complete: boolean;
}

export interface ForgeThread {
  id: string;
  place: Place;
  /** The lines are no longer in the diff, so `place` is where they were. */
  outdated: boolean;
  resolved: boolean;
  /** Never empty. */
  comments: ForgeComment[];
}

export interface ForgeComment {
  id: string;
  author: string;
  body: string;
  at: string;
  url: string;
  mine: boolean;
}

export interface ForgeCommit {
  /** The first line of its message. */
  subject: string;
  /** When it was written, by its author's clock. A rebase keeps this and changes the other date. */
  authoredAt: string;
  isMerge: boolean;
}

/** A line in the diff, with the running line number of both sides. */
export interface PostedLine {
  kind: 'same' | 'added' | 'removed';
  old: number;
  new: number;
}

export type PostedPlace =
  | { kind: 'change' }
  | { kind: 'file'; path: string; oldPath: string }
  | {
      kind: 'lines';
      path: string;
      oldPath: string;
      side: Side;
      start: PostedLine;
      end: PostedLine;
    };

export interface CommentToPost {
  id: string;
  place: PostedPlace;
  body: string;
}

export interface ReviewToPost {
  commits: { base: string; start: string; head: string };
  comments: CommentToPost[];
  verdict: Verdict;
  /** May be empty. */
  summary: string;
}

/** Where posting has got to. Only the adapter that made it reads it. */
export type PostingProgress = Readonly<Record<string, string | number | boolean | null>>;

export interface PostingResult {
  /**
   * - `posted`: everything is on the forge.
   * - `partly_posted`: some of it is. Posting again does the rest.
   * - `not_posted`: nothing is, and nothing is left behind.
   * - `interrupted`: it isn't known. Posting again finds out and continues.
   */
  outcome: 'posted' | 'partly_posted' | 'not_posted' | 'interrupted';
  /** One for each comment, by its ID. */
  comments: Record<string, CommentResult>;
  problem: ForgeProblem | null;
}

export type CommentResult =
  | { state: 'waiting' }
  | { state: 'posted'; url: string | null }
  | { state: 'refused'; reason: string }
  /** It was sent, and can't be found now. It may have been posted, so it isn't sent again. */
  | { state: 'unconfirmed' };

export interface Posting {
  /** Undefined when starting. When continuing, what was last given to `saveProgress`. */
  progress: PostingProgress | undefined;
  /** Called before each step that can't be repeated safely without knowing about it. */
  saveProgress(progress: PostingProgress): void;
}

export interface Forge {
  readonly name: ForgeName;
  /** The user name the token belongs to. */
  whoAmI(): Promise<ForgeResult<string>>;
  /**
   * Names of the repositories the user works with, the last active ones first, or of those of one
   * owner. GitHub leaves an organization's out unless it is asked for them by name, when the token
   * is a fine-grained one.
   */
  listRepositories(owner?: string): Promise<ForgeResult<string[]>>;
  findRepository(repository: string): Promise<ForgeResult<ForgeRepository>>;
  /** Open changes that ask for the user's review, or have been reviewed by them. */
  listToReview(): Promise<ForgeResult<ForgeChange[]>>;
  /** Open changes by the user. */
  listMine(): Promise<ForgeResult<ForgeChange[]>>;
  /** All open changes. Those that wait on one of the user's groups have it in `request`. */
  listOpen(repository: string): Promise<ForgeResult<ForgeChange[]>>;
  readChange(ref: ChangeRef): Promise<ForgeResult<ForgeChangeDetail>>;
  readDiff(ref: ChangeRef): Promise<ForgeResult<ForgeDiff>>;
  readThreads(ref: ChangeRef): Promise<ForgeResult<ForgeThread[]>>;
  /** The commits of a change, the newest hundred at most, in no certain order. */
  readCommits(ref: ChangeRef): Promise<ForgeResult<ForgeCommit[]>>;
  readFile(repository: string, path: string, commit: string): Promise<ForgeResult<string>>;
  /**
   * Posts a review as one. Safe to call again with the last saved progress after any failure,
   * including a crash or a lost answer: it never posts anything twice.
   */
  postReview(ref: ChangeRef, review: ReviewToPost, posting: Posting): Promise<PostingResult>;
  /**
   * Ends an unfinished posting: finds out what of it is public, and removes the rest, which only
   * the user can see. It publishes nothing.
   */
  stopReview(
    ref: ChangeRef,
    review: ReviewToPost,
    progress: PostingProgress,
  ): Promise<PostingResult>;
}

/** Opens a connection's account on its forge. */
export type OpenForge = (connection: {
  service: ForgeName;
  /** Where a self-hosted forge is. Null for github.com and gitlab.com. */
  address: string | null;
  token: string;
}) => Forge;
