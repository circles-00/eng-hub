import type { AiReview, Change, Remark } from '@eng/contracts';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result } from '../result';
import { findChange, latestAiReview, toAiReview, toChange } from './change-state';
import { toRemark } from './remarks';

/** What was found in a change, by AI and by the user, as the hub has it. */
export function readFindings(
  workspace: WorkspaceContext,
  changeId: string,
): Result<{ change: Change; aiReview: AiReview | null; findings: Remark[] }> {
  const change = findChange(workspace, changeId);
  if (!change.ok) return change;
  const review = latestAiReview(workspace, changeId);
  return done({
    change: toChange(workspace, change.value),
    aiReview: review ? toAiReview(review) : null,
    findings: workspace.remarks.listFor(changeId).map(toRemark),
  });
}
