import type {
  AgentDefaults,
  AgentPermissions,
  AgentPrPolicy,
  AgentSource,
  AgentTool,
  AiReview,
  CalendarConnection,
  DayNoteKind,
  FollowUpThread,
  LibraryKind,
  MachineCheck,
  MachineTools,
  McpConnection,
  Project,
  RedmineEntrySync,
  RedmineIssueRef,
  RedmineSettings,
  Remark,
  ReviewSettings,
  Submission,
  TodayCalendarEvent,
  ToolUsageItem,
  UsageRefreshMinutes,
  UserQuestion,
  WaitingPrompt,
} from '@eng/contracts';
import type { Anchor } from '@eng/diff';
import type { AgentActivity } from './agent-runtime';
import type {
  ForgeChange,
  ForgeChangeDetail,
  ForgeDiff,
  ForgeProblem,
  ForgeThread,
  PostingProgress,
  ReviewToPost,
} from './forge';
import type { WorktreeStart } from './working-copies';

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
  /** For the user's own changes, read without opening them. */
  feedback?: StoredFeedback;
  /** By thread: when the newest comment was written that the user has dealt with. */
  handled?: Record<string, string>;
}

/** What others said on a change and is not settled. */
export interface StoredFeedback {
  readAt: string;
  /** Which update of the change it is from. Null when it could not be read. */
  updatedAt: string | null;
  /**
   * Only the last comment of others in each, cut short. What was saved before the hub knew which
   * ones are unresolved doesn't have it, and is read again.
   */
  threads?: ForgeThread[];
  /** When the newest commit that can answer a comment was written. Null when there is none. */
  answeredAt?: string | null;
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
  /** As in `StoredFeedback`. Only for the user's own changes. */
  answeredAt?: string | null;
  readAt: string;
}

/** The diff at one head commit. */
export interface StoredDiff extends ForgeDiff {
  id: string;
  changeId: string;
  commit: string;
}

export interface StoredRemark extends Omit<Remark, 'fix'> {
  changeId: string;
  /** Remarks that were saved before there were fixes to check don't have it. */
  fix?: Remark['fix'];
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

export interface StoredAiReview extends Omit<AiReview, 'canFollowUp'> {
  /** The tool's name for the conversation that follow-ups go on with. The browser never sees it. */
  sessionId: string | null;
  /** Checkout path on the machine where the review ran. */
  checkoutFolder: string;
}

export type StoredFollowUpThread = FollowUpThread;

/** One of the workspace's machines. Other workspaces may have the same one, on their own terms. */
export interface StoredMachine {
  id: string;
  /** Its name on Tailscale, or its name or address on the local network. */
  device: string;
  /** Such as `linux` or `macOS`. Empty until the first check of one that Tailscale doesn't know. */
  system: string;
  /** Null for the hub's own computer. */
  login: { user: string; hostKey: string; fingerprint: string } | null;
  /** Claude has a sign-in and settings of its own for this workspace there. */
  ownClaude: boolean;
  check: MachineCheck | null;
  /** The coding tools that were last found there. */
  tools?: MachineTools | undefined;
  /** Identifies the rules and skills that were last sent there. */
  library: SentLibrary | null;
  /** The same for each project that was worked on there, by project ID. */
  projectLibraries?: Record<string, SentLibrary>;
}

export interface SentLibrary {
  at: string;
  fingerprint: string;
}

export interface StoredItemFile {
  path: string;
  content: string;
  encoding: 'utf8' | 'base64';
}

/** A rule, a skill or an agent profile. */
export interface StoredItem {
  id: string;
  kind: LibraryKind;
  name: string;
  files: StoredItemFile[];
  changedAt: string;
}

/** How a project differs from its workspace in one item, which it finds by kind and name. */
export interface StoredProjectItem extends StoredItem {
  projectId: string;
  /** The project goes without the workspace's item. It has no files then. */
  isOff: boolean;
  /** There was something of this name to take the place of when it was made. */
  replaces: boolean;
}

/** There is one, under the ID `settings`, once the user has saved it. */
export interface StoredReviewSettings extends ReviewSettings {
  id: string;
}

/** There is one, under the ID `settings`, once the user has saved it. */
export interface StoredAgentSettings extends AgentDefaults {
  id: string;
}

/** Cached tool usage snapshots (`id = "${machineId}:${tool}"`) plus `id = "settings"` for refresh interval. */
export type StoredToolUsageRecord =
  | { id: 'settings'; kind: 'settings'; refreshMinutes: UsageRefreshMinutes }
  | (ToolUsageItem & { kind: 'snapshot' });

export interface StoredCalendar extends CalendarConnection {
  username: string | null;
}

export type StoredCalendarEvent = TodayCalendarEvent;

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
  readonly aiReviews: ChangeRecords<StoredAiReview>;
  readonly followUps: ChangeRecords<StoredFollowUpThread>;
  readonly reviewSettings: Records<StoredReviewSettings>;
}

/** Between two moments, in UTC. */
export interface ClockTime {
  startedAt: string;
  /** Null while its timer runs. */
  endedAt: string | null;
  day?: undefined;
}

/** Time without a start. It belongs to a calendar day, whatever the time zone. */
export interface DayTime {
  day: string;
  seconds: number;
  startedAt?: undefined;
}

export type StoredTimeEntry = {
  id: string;
  ticketKey: string;
  ticketSummary: string | null;
  comment: string;
  /** The Jira site the ticket is on, when that is known. */
  site: { connectionId: string; address: string } | null;
  /** Set once pushed to or pulled from Redmine. Synced entries are immutable. */
  redmine?: RedmineEntrySync | null;
} & (ClockTime | DayTime);

export interface StoredRedmineSettings extends RedmineSettings {
  /** Same as `connectionId`. */
  id: string;
}

export interface StoredRedmineLink {
  /** `${connectionId}:${ticketKey}` */
  id: string;
  connectionId: string;
  ticketKey: string;
  issue: RedmineIssueRef;
  linkedAt: string;
}

export interface StoredDayNote {
  id: string;
  kind: DayNoteKind;
  text: string;
  ticketKey: string | null;
  person: string | null;
  followUpDate: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

/** Everything about Day (time entries, blockers/risks/waiting-on, Redmine sync) in a workspace. */
export interface DayStores {
  readonly timeEntries: Records<StoredTimeEntry>;
  /** The IDs of deleted ones, so that a late request can't bring one back. */
  readonly removedTimeEntries: Records<{ id: string }>;
  readonly dayNotes: Records<StoredDayNote>;
  readonly redmineSettings: Records<StoredRedmineSettings>;
  readonly redmineLinks: Records<StoredRedmineLink>;
}

export interface StoredAgent {
  id: string;
  title: string;
  prompt: string;
  permissions: AgentPermissions;
  source: AgentSource;
  machineId: string;
  device: string;
  repository: string | null;
  /** Agents that were started before projects had rules and skills of their own don't have it; null for standalone directory agents. */
  projectId?: string | null;
  /** What it may do with its commits. Agents that were started before this was kept don't have it. */
  prPolicy?: AgentPrPolicy;
  /** Set once it got comments later. It has them all then. */
  comments?: StoredComments;
  /** The copy of the rules and skills that it was started with, from the home folder. */
  library?: string;
  /** The user's own checkout, as a full path. */
  checkout: string;
  /** Set when the hub made a worktree for it, or is about to. */
  worktree: {
    branch: string;
    place: string;
    from: WorktreeStart;
    /** It is on the branch of a change, which stays when the agent is removed. */
    keepsBranch?: boolean;
  } | null;
  /**
   * Where it works, as a full path, and the commit that was there when it started. For conflicts
   * also the commit that it is to merge.
   */
  work: { folder: string; base: string; targetCommit?: string } | null;
  tool: AgentTool;
  /** Null leaves it to the tool. */
  model: string | null;
  /** The tool's own name for the conversation. Null until it has one. */
  conversation: string | null;
  /** An earlier version of the hub started it, and it may still run where this one can't see it. */
  startedEarlier: boolean;
  /**
   * - `starting`: the hub is at one of the steps of starting it.
   * - `running`: it was started, and was still there when last seen.
   * - `stopped`: it ended, or could not start.
   */
  phase: 'starting' | 'running' | 'stopped';
  step: string | null;
  problem: string | null;
  /** What it was last seen doing. Null until it is seen. */
  seen: { activity: AgentActivity; turn: number; doing: string | null } | null;
  startedAt: string;
  changedAt: string;
  /** It finished something, and the user has not looked at it since. */
  unread: boolean;
}

/** Threads on the change whose branch an agent is on. */
export interface StoredComments {
  changeId: string;
  threadIds: string[];
}

/** What the user sent to an agent, until it is there. */
export interface StoredPrompt extends Omit<WaitingPrompt, 'state'> {
  /** Also of one that was started elsewhere. */
  agentId: string;
  /** Those that were sent are kept for a while without their text, so that none goes twice. */
  state: WaitingPrompt['state'] | 'sent';
}

/** The token itself is never kept. */
export interface StoredMcpConnection extends McpConnection {
  tokenHash: string;
  /** Set for one that the hub gave an agent. It ends with the agent. */
  agentId: string | null;
}

export interface StoredUserQuestion extends Omit<UserQuestion, 'isWaitedFor'> {
  /** What it was asked through. An agent gets another one when it is started again. */
  connectionId: string;
  /** `ended`: a day went by, or whoever asked is gone. */
  state: 'open' | 'answered' | 'dismissed' | 'ended';
  /** Null unless it was answered. */
  answer: string | null;
}
