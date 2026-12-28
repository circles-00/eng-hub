import type { Project, Remark, Submission } from '@eng/contracts';
import type { Anchor } from '@eng/diff';
import type {
  ForgeChange,
  ForgeChangeDetail,
  ForgeDiff,
  ForgeProblem,
  ForgeThread,
  PostingProgress,
  ReviewToPost,
} from './forge';

/** Things of one kind that a workspace keeps, each saved and read whole. */
export interface Records<Item extends { id: string }> {
  /** In the order they were first saved. */
  list(): Item[];
  find(id: string): Item | undefined;
  /** Adds it, or replaces the one with its ID. */
  save(item: Item): void;
  remove(id: string): void;
}

/** Records that belong to one change. */
export interface ChangeRecords<Item extends { id: string; changeId: string }>
  extends Records<Item> {
  listFor(changeId: string): Item[];
}

export interface StoredChange {
  id: string;
  connectionId: string;
  /** As the forge last described it. */
  listed: ForgeChange;
  /** When it was hidden, and which request it had then. */
  hidden: { at: string; requestedAt: string | null } | null;
  /** The head commit when the user last looked. */
  looked: { commit: string; at: string } | null;
  /** The head commit when a review was last posted from here. */
  reviewedCommit: string | null;
}

/** Which changes a connection listed when it was last asked. The ID is that of the connection. */
export interface StoredLists {
  id: string;
  /** When all of it was last read. */
  completeAt: string | null;
  triedAt: string;
  problem: ForgeProblem | null;
  /** IDs of changes. */
  toReview: string[];
  mine: string[];
  /** By project ID. */
  open: Record<string, string[]>;
}

/** What the forge last said about a change that the user opened. The ID is that of the change. */
export interface StoredDetail {
  id: string;
  changeId: string;
  detail: ForgeChangeDetail;
  threads: ForgeThread[];
  readAt: string;
}

/** The diff at one head commit. */
export interface StoredDiff extends ForgeDiff {
  id: string;
  changeId: string;
  commit: string;
}

export interface StoredRemark extends Remark {
  changeId: string;
  /** The commit that `place` is about. */
  commit: string;
  /** For remarks on lines. */
  anchor: Anchor | null;
}

/** The ID is made of the change and the path. */
export interface StoredViewedFile {
  id: string;
  changeId: string;
  /** What the file's changes were when it was marked. */
  fingerprint: string;
}

export interface StoredSubmission extends Submission {
  changeId: string;
  review: ReviewToPost;
  progress: PostingProgress | null;
}

/** Everything about projects and reviews that a workspace keeps. */
export interface ReviewStores {
  readonly projects: Records<Project>;
  readonly changes: Records<StoredChange>;
  readonly changeLists: Records<StoredLists>;
  readonly details: ChangeRecords<StoredDetail>;
  readonly diffs: ChangeRecords<StoredDiff>;
  readonly remarks: ChangeRecords<StoredRemark>;
  readonly viewedFiles: ChangeRecords<StoredViewedFile>;
  readonly submissions: ChangeRecords<StoredSubmission>;
}
