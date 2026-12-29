import type {
  FoundTool,
  Place,
  Reviewer,
  ReviewModel,
  ReviewTool,
  Severity,
  TicketCoverage,
  Verdict,
} from '@eng/contracts';
import type { NewFinding } from '../reviews/remarks';
import type { MachineAccess, MachineProblem, MachineResult } from './machine-access';
import type { WorkspaceContext } from './workspace-context';

export interface TicketDetail {
  key: string;
  title: string;
  description: string;
  comments: { author: string; body: string }[];
}

/** Optional read-only ticket reader (wired to Jira Cloud when available). */
export interface TicketReader {
  read(workspace: WorkspaceContext, ticketKey: string): Promise<TicketDetail | null>;
}

export type ReviewEngineProblem =
  | { kind: 'machine'; problem: MachineProblem }
  | { kind: 'cancelled' }
  | { kind: 'session_unavailable'; message: string }
  | { kind: 'failed'; message: string };

export type ReviewEngineResult<Value> =
  { ok: true; value: Value } | { ok: false; problem: ReviewEngineProblem };

export interface ReviewCommentContext {
  id: string;
  author: string;
  place: Place;
  body: string;
  url: string;
}

/** The rules and skills that a review follows, whichever tool makes it. */
export interface ReviewLibrary {
  /** Its copy on the machine, relative to the home folder. */
  folder: string;
  /** All rules as one text. */
  rules: string;
  skills: ReviewSkill[];
}

export interface ReviewSkill {
  name: string;
  description: string;
  /** Of its `SKILL.md`, inside the library's folder. */
  path: string;
  /** Those of its files that are not text, inside the library's folder. */
  otherFiles: string[];
}

/** Which review, and where on the machine it finds what it needs. */
export interface ReviewRun extends Reviewer {
  reviewId: string;
  workspaceId: string;
  machine: MachineAccess;
  checkoutFolder: string;
  /** For Claude, relative to the home folder. Null for the machine's own Claude settings. */
  claudeFolder: string | null;
  library: ReviewLibrary;
  headCommit: string;
}

export interface ReviewRequest extends ReviewRun {
  /** The default ones. Null when the workspace has its own, which are among its rules. */
  reviewRules: string | null;
  baseBranch: string;
  change: {
    title: string;
    description: string;
    sourceBranch: string;
    targetBranch: string;
  };
  /** Unified diff of all changed files at `headCommit`. */
  diff: string;
  existingComments: ReviewCommentContext[];
  /** What earlier AI reviews of this change found and must not come again. */
  earlierFindings: { place: Place; text: string }[];
  /** Those whose fix the user accepted. They must come again when the problem is still there. */
  acceptedFixes: { place: Place; text: string }[];
  ticket: TicketDetail | null;
  onProgress: (step: string) => void;
}

export interface ReviewOutput {
  sessionId: string | null;
  /** What made it. Null when the tool doesn't tell. */
  model: string | null;
  /** Files of the library that the tool can't open. */
  notGiven: string[];
  summary: string;
  verdict: Verdict;
  ticketCoverage: TicketCoverage | null;
  findings: NewFinding[];
  /** How many parts of the answer were left out, as they could not be read. */
  unreadable: number;
}

export interface FollowUpRequest extends ReviewRun {
  turnId: string;
  sessionId: string;
  context: {
    place: Place;
    finding: {
      severity: Severity | null;
      text: string;
      explanation: string | null;
      evidence: string | null;
      suggestion: string | null;
    } | null;
    codeExcerpt: string | null;
    previousMessages: { role: 'user' | 'assistant'; text: string }[];
  };
  question: string;
  onChunk: (chunk: string) => void;
}

export interface FollowUpOutput {
  text: string;
}

export interface ReviewEngine {
  review(request: ReviewRequest): Promise<ReviewEngineResult<ReviewOutput>>;
  followUp(request: FollowUpRequest): Promise<ReviewEngineResult<FollowUpOutput>>;
  /** Stops a running review or follow-up by its `reviewId` or `turnId`. */
  cancel(runId: string): Promise<void>;
  /** Removes what a review left on the machine when the hub stopped in the middle of it. */
  cleanUp(run: ReviewRun): Promise<void>;
}

/** The coding tools on a machine. Nothing here reads or copies how they are signed in. */
export interface ReviewTools {
  find(
    machine: MachineAccess,
    options: { claudeFolder: string | null },
  ): Promise<MachineResult<FoundTool[]>>;
  /** Empty when the tool has no list of its own. */
  models(machine: MachineAccess, tool: ReviewTool): Promise<ReviewEngineResult<ReviewModel[]>>;
  /** Non-secret quota and local session usage snapshot text from the machine. */
  probeUsage?(
    machine: MachineAccess,
    options: { claudeFolder: string | null },
  ): Promise<MachineResult<string>>;
}
