import type { Place, Severity, TicketCoverage, Verdict } from '@eng/contracts';
import type { NewFinding } from '../reviews/remarks';
import type { MachineAccess, MachineProblem } from './machines';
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

export interface ReviewRequest {
  reviewId: string;
  workspaceId: string;
  machine: MachineAccess;
  checkoutFolder: string;
  /** Relative to home, or null when using the machine's own Claude settings. */
  claudeFolder: string | null;
  /** Relative to home: `.local/share/eng-system/<workspaceId>/library`. */
  libraryFolder: string;
  /** Rules appended to Claude's system prompt. */
  rulesText: string;
  /** Exact head commit SHA to inspect in a clean detached worktree. */
  headCommit: string;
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
  ticket: TicketDetail | null;
  onProgress: (step: string) => void;
}

export interface ReviewOutput {
  sessionId: string | null;
  summary: string;
  verdict: Verdict;
  ticketCoverage: TicketCoverage | null;
  findings: NewFinding[];
}

export interface FollowUpRequest {
  turnId: string;
  reviewId: string;
  workspaceId: string;
  machine: MachineAccess;
  checkoutFolder: string;
  claudeFolder: string | null;
  libraryFolder: string;
  rulesText: string;
  headCommit: string;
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
}
