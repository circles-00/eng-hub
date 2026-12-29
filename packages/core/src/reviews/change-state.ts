import type { AiReview, Change, Project } from '@eng/contracts';
import type { ForgeChange } from '../ports/forge';
import type { StoredAiReview, StoredChange, StoredSubmission } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { isForge } from './account';
import { readUnresolved } from './unresolved';

export function findChange({ changes }: WorkspaceContext, id: string): Result<StoredChange> {
  const change = changes.find(id);
  return change
    ? done(change)
    : refused('not_found', 'This change does not exist in this workspace.');
}

/** Hidden until the user's review is requested again. */
export function isHidden({ hidden, listed }: StoredChange): boolean {
  if (!hidden) return false;
  const { request } = listed;
  return !request || (hidden.requestedAt !== null && request.at <= hidden.requestedAt);
}

export function toChange(
  workspace: WorkspaceContext,
  change: StoredChange,
  drafts = countDrafts(workspace, change.id),
): Change {
  const service = workspace.connections.find(change.connectionId)?.service;
  if (!service || !isForge(service)) throw new Error('A change needs a connection to its forge');
  const { reviewed: _, headCommit: __, ...listed } = change.listed;
  const ai = latestAiReview(workspace, change.id);
  return {
    ...listed,
    // Changes that were saved before these were read don't have them until the next reading.
    conflicts: listed.conflicts ?? null,
    changesRequested: listed.changesRequested ?? [],
    approvals: listed.approvals ?? { by: [], enough: false },
    unresolvedComments: readUnresolved(workspace, change)?.length ?? null,
    id: change.id,
    service,
    review: reviewStateOf(change),
    returned: change.hidden !== null && !isHidden(change),
    drafts,
    aiReview: ai
      ? { state: ai.state, findings: ai.findingsAdded + ai.findingsKnown, verdict: ai.verdict }
      : null,
  };
}

export function toAiReview({ sessionId, checkoutFolder: _, ...review }: StoredAiReview): AiReview {
  return {
    ...review,
    canFollowUp: sessionId !== null && review.state === 'finished',
  };
}

export function latestAiReview(
  { aiReviews }: WorkspaceContext,
  changeId: string,
): StoredAiReview | undefined {
  return aiReviews.listFor(changeId).at(-1);
}

export function findProjectForChange(
  { projects }: WorkspaceContext,
  change: Pick<StoredChange, 'connectionId' | 'listed'>,
): Project | undefined {
  const repo = change.listed.repository.toLowerCase();
  return projects
    .list()
    .find(
      (project) =>
        project.connectionId === change.connectionId && project.repository.toLowerCase() === repo,
    );
}

/** A forge works conflicts out in the background. Until it has, the last answer stays. */
export function keepConflicts(listed: ForgeChange, before: ForgeChange | undefined): ForgeChange {
  return { ...listed, conflicts: listed.conflicts ?? before?.conflicts ?? null };
}

export function countDrafts({ remarks }: WorkspaceContext, changeId: string): number {
  return remarks
    .listFor(changeId)
    .filter(({ decision, posted }) => decision === 'accepted' && !posted).length;
}

export function latestSubmission(
  { submissions }: WorkspaceContext,
  changeId: string,
): StoredSubmission | undefined {
  return submissions.listFor(changeId).at(-1);
}

/** Whether forgetting the change would lose words of the user, or the way to finish posting them. */
export function hasUnsent(workspace: WorkspaceContext, changeId: string): boolean {
  return (
    countDrafts(workspace, changeId) > 0 ||
    latestSubmission(workspace, changeId)?.unfinished === true
  );
}

/** Forgets everything about a change. */
export function removeChange(workspace: WorkspaceContext, id: string): void {
  const { changes, details, diffs, remarks, submissions, viewedFiles, aiReviews, followUps } =
    workspace;
  for (const records of [details, diffs, remarks, submissions, viewedFiles, aiReviews, followUps]) {
    for (const record of records.listFor(id)) records.remove(record.id);
  }
  changes.remove(id);
}

function reviewStateOf({ listed, reviewedCommit }: StoredChange): Change['review'] {
  const { request, reviewed, headCommit } = listed;
  const hasReviewed = reviewed !== null || reviewedCommit !== null;
  if (request) return hasReviewed ? 'updated' : 'new';
  if (!reviewed) return null;
  const commits = [reviewed.commit, reviewedCommit].filter((commit) => commit !== null);
  // GitLab doesn't tell which commit a review made on its own site was about.
  return commits.length === 0 || commits.includes(headCommit) ? 'waiting' : 'updated';
}
