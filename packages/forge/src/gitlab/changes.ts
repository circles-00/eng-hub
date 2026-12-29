import type { ForgeChange } from '@eng/core';
import { z } from 'zod';

export const changeFields = `fragment ChangeFields on MergeRequest {
  iid title webUrl createdAt updatedAt draft sourceBranch targetBranch diffHeadSha
  sourceProjectId targetProjectId
  author { username }
  project { fullPath }
  diffStatsSummary { additions deletions fileCount }
  headPipeline { status }
  conflicts
  approved approvedBy { nodes { username } }
  reviewers { nodes { username mergeRequestInteraction { reviewState } } }
}`;

export const changeSchema = z.object({
  iid: z.string(),
  title: z.string(),
  webUrl: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  draft: z.boolean(),
  sourceBranch: z.string(),
  targetBranch: z.string(),
  // Null when the fork was deleted.
  sourceProjectId: z.number().nullable(),
  targetProjectId: z.number(),
  // These are null while GitLab still prepares a new merge request.
  diffHeadSha: z.string().nullable(),
  diffStatsSummary: z
    .object({ additions: z.number(), deletions: z.number(), fileCount: z.number() })
    .nullable(),
  author: z.object({ username: z.string() }).nullable(),
  project: z.object({ fullPath: z.string() }),
  headPipeline: z.object({ status: z.string() }).nullable(),
  conflicts: z.boolean(),
  // True for one without rules too, although nobody has approved it.
  approved: z.boolean(),
  approvedBy: z.object({ nodes: z.array(z.object({ username: z.string() })) }).nullable(),
  reviewers: z
    .object({
      nodes: z.array(
        z.object({
          username: z.string(),
          mergeRequestInteraction: z.object({ reviewState: z.string().nullable() }).nullable(),
        }),
      ),
    })
    .nullable(),
});

const checksByStatus: Record<string, ForgeChange['checks']> = {
  SUCCESS: 'passed',
  FAILED: 'failed',
  CANCELED: 'failed',
  SKIPPED: 'none',
};

const submitted = ['REVIEWED', 'REQUESTED_CHANGES', 'APPROVED', 'UNAPPROVED'];

export function toForgeChange(change: z.infer<typeof changeSchema>, me: string): ForgeChange {
  const mine = change.reviewers?.nodes.find(({ username }) => username === me);
  // A reviewer whose state is unknown has still been asked.
  const state = mine && (mine.mergeRequestInteraction?.reviewState ?? 'UNREVIEWED');
  const isWaitingForMe =
    state === 'UNREVIEWED' || state === 'REVIEW_STARTED' || state === 'UNAPPROVED';
  const createdAt = utc(change.createdAt);
  return {
    repository: change.project.fullPath,
    number: Number(change.iid),
    title: change.title,
    author: change.author?.username ?? 'ghost',
    url: change.webUrl,
    createdAt,
    updatedAt: utc(change.updatedAt),
    draft: change.draft,
    sourceBranch: change.sourceBranch,
    targetBranch: change.targetBranch,
    headCommit: change.diffHeadSha ?? '',
    fromFork: change.sourceProjectId !== change.targetProjectId,
    size: change.diffStatsSummary && {
      files: change.diffStatsSummary.fileCount,
      additions: change.diffStatsSummary.additions,
      deletions: change.diffStatsSummary.deletions,
    },
    checks: change.headPipeline
      ? (checksByStatus[change.headPipeline.status] ?? 'running')
      : 'none',
    conflicts: change.conflicts,
    // Asking a reviewer again takes their request for changes away on GitLab.
    changesRequested: (change.reviewers?.nodes ?? [])
      .filter((each) => each.mergeRequestInteraction?.reviewState === 'REQUESTED_CHANGES')
      .map(({ username }) => ({ by: username, askedAgain: false })),
    approvals: {
      by: (change.approvedBy?.nodes ?? []).map(({ username }) => username),
      enough: change.approved,
    },
    mine: change.author?.username === me,
    request: isWaitingForMe ? { at: createdAt, groups: [] } : null,
    reviewed: state && submitted.includes(state) ? { commit: null } : null,
  };
}

export function utc(time: string): string {
  return new Date(time).toISOString();
}
