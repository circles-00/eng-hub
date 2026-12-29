import { z } from 'zod';
import { aiReviewSchema, aiReviewSummarySchema, followUpThreadSchema } from './ai-reviews';
import { doneSchema } from './done';
import { forgeNameSchema } from './forges';
import { placeSchema } from './places';
import { remarkSchema, submissionSchema } from './reviews';
import type { RouteContract } from './route';

/** A pull request on GitHub or a merge request on GitLab. */
const changeSchema = z.object({
  id: z.string(),
  service: forgeNameSchema,
  repository: z.string(),
  number: z.number(),
  title: z.string(),
  author: z.string(),
  url: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  draft: z.boolean(),
  sourceBranch: z.string(),
  targetBranch: z.string(),
  /** Null while the forge has not counted them. */
  size: z.object({ files: z.number(), additions: z.number(), deletions: z.number() }).nullable(),
  /** `unknown`: the token may not read them. */
  checks: z.enum(['passed', 'failed', 'running', 'none', 'unknown']),
  /** Whether it conflicts with its target branch. Null when the forge has not worked it out yet. */
  conflicts: z.boolean().nullable(),
  /** Reviewers whose request for changes still stands, and whether they were asked to look again. */
  changesRequested: z.array(z.object({ by: z.string(), askedAgain: z.boolean() })),
  /** Reviewers whose approval still stands, and whether the forge needs no more of them. */
  approvals: z.object({ by: z.array(z.string()), enough: z.boolean() }),
  mine: z.boolean(),
  /** For the user's own changes. Null for others, and until their comments were read. */
  unresolvedComments: z.number().nullable(),
  /** Null when the user's review is not being asked for. */
  request: z
    .object({
      at: z.iso.datetime(),
      /** Teams or approval groups of the user that were asked, when it was not only the user. */
      groups: z.array(z.string()),
    })
    .nullable(),
  /**
   * - `new`: waits for the user's first review.
   * - `updated`: has new code since the user's review, or asks for another one.
   * - `waiting`: reviewed, and the author has not answered yet.
   *
   * Null for a change that doesn't involve the user as a reviewer.
   */
  review: z.enum(['new', 'updated', 'waiting']).nullable(),
  /** It was hidden, and came back because a review was requested again. */
  returned: z.boolean(),
  /** Comments that are saved and not posted yet. */
  drafts: z.number(),
  /** Latest AI review status for this change. */
  aiReview: aiReviewSummarySchema.nullable(),
});

export type Change = z.infer<typeof changeSchema>;

export const changeListSchema = z.enum(['to_review', 'mine', 'open', 'hidden']);

export type ChangeListName = z.infer<typeof changeListSchema>;

const changeListsSchema = z.object({
  /** Newest first. */
  groups: z.array(
    z.object({
      connectionId: z.string(),
      service: forgeNameSchema,
      repository: z.string(),
      /** Null when the repository has not been added as a project. */
      projectId: z.string().nullable(),
      changes: z.array(changeSchema),
    }),
  ),
  counts: z.object({
    to_review: z.number(),
    mine: z.number(),
    open: z.number(),
    hidden: z.number(),
    /** Those to review that wait for the user, and not for the author. */
    needsYou: z.number(),
  }),
  sources: z.array(
    z.object({
      connectionId: z.string(),
      label: z.string(),
      service: forgeNameSchema,
      /** When all of it was last read. Null when it never was. */
      updatedAt: z.iso.datetime().nullable(),
      /** Why the newest state could not be read. What is shown is from the time before. */
      problem: z.string().nullable(),
      retryAt: z.iso.datetime().nullable(),
    }),
  ),
});

export type ChangeLists = z.infer<typeof changeListsSchema>;

export const listChangesRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/changes',
  query: z.object({
    list: changeListSchema.default('to_review'),
    /** Asks GitHub and GitLab now, instead of once a minute at most. */
    refresh: z.literal('now').optional(),
    /** Answers at once with what the hub has saved, without asking them. */
    saved: z.literal('yes').optional(),
  }),
  response: changeListsSchema,
} as const satisfies RouteContract;

const changeIdsSchema = z.object({ changeIds: z.array(z.string()).min(1).max(1_000) });

export const hideChangesRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/changes/hide',
  body: changeIdsSchema,
  response: doneSchema,
} as const satisfies RouteContract;

export const unhideChangesRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/changes/unhide',
  body: changeIdsSchema,
  response: doneSchema,
} as const satisfies RouteContract;

const commentSchema = z.object({
  id: z.string(),
  author: z.string(),
  body: z.string(),
  at: z.iso.datetime(),
  url: z.string(),
  mine: z.boolean(),
});

const threadSchema = z.object({
  id: z.string(),
  place: placeSchema,
  /** The code changed, so `place` is where the lines were. */
  outdated: z.boolean(),
  resolved: z.boolean(),
  comments: z.array(commentSchema),
});

export type Thread = z.infer<typeof threadSchema>;

export const changedFileSchema = z.object({
  path: z.string(),
  oldPath: z.string(),
  status: z.enum(['added', 'removed', 'modified', 'renamed', 'copied']),
  additions: z.number(),
  deletions: z.number(),
  oldMode: z.string().nullable(),
  newMode: z.string().nullable(),
  generated: z.boolean(),
  /**
   * Why there are no lines to show, if that is the case. `unchanged`: a merge would have changed
   * it, and it was kept as it was.
   */
  omitted: z.enum(['binary', 'too_large', 'unchanged']).nullable(),
  /** Stays while the file's own changes stay the same. */
  viewed: z.boolean(),
  /** Compared with the user's last look. Null when there is nothing to compare. */
  sinceLook: z.enum(['same', 'changed', 'new']).nullable(),
});

export type ChangedFile = z.infer<typeof changedFileSchema>;

const openChangeSchema = z.object({
  change: changeSchema,
  /** The project this change belongs to, or null when its repository is not added as a project. */
  projectId: z.string().nullable(),
  description: z.string(),
  open: z.boolean(),
  /** The commit that everything here is about. */
  headCommit: z.string(),
  /** In the order of the forge. Their lines come from `readPatchesRoute`. */
  files: z.array(changedFileSchema),
  /** False when the forge gives only some of the files of a very large change. */
  complete: z.boolean(),
  threads: z.array(threadSchema),
  /** The threads that wait for the user, newest first. Only for the user's own changes. */
  unresolved: z.array(z.string()),
  /** The threads that the user marked as handled, where nobody wrote anything since. */
  handled: z.array(z.string()),
  remarks: z.array(remarkSchema),
  /** The latest AI review run for this change. */
  aiReview: aiReviewSchema.nullable(),
  /** Persisted follow-up threads on findings or selected lines. */
  followUps: z.array(followUpThreadSchema),
  /** The last one, which may still be unfinished. */
  submission: submissionSchema.nullable(),
  /** Set when there are new commits since the user's last look. */
  newCommits: z
    .object({
      lookedCommit: z.string(),
      lookedAt: z.iso.datetime(),
      /** Files that were part of the change then, and no longer are. */
      gone: z.array(z.string()),
    })
    .nullable(),
  /** Why the newest state could not be read. What is shown is from `readAt`. */
  problem: z.string().nullable(),
  readAt: z.iso.datetime(),
});

export type OpenChange = z.infer<typeof openChangeSchema>;

export const openChangeRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/changes/:changeId',
  query: z.object({
    /** Answers at once with what the hub has saved, if anything, without asking the forge. */
    saved: z.literal('yes').optional(),
  }),
  response: openChangeSchema,
} as const satisfies RouteContract;

/** Must match `headCommit`, so that nobody acts on code they have not seen. */
const commitSchema = z.string().regex(/^[0-9a-f]{40,64}$/, 'Not a commit.');
const numberSchema = z
  .string()
  .regex(/^\d{1,9}$/, 'Not a number.')
  .transform(Number);

export const readPatchesRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/changes/:changeId/patches',
  query: z.object({
    commit: commitSchema,
    /** Position in `files` to start from. */
    from: numberSchema.optional(),
  }),
  response: z.object({
    patches: z.array(
      z.object({
        path: z.string(),
        /** Hunks in the unified format. Null when the file has no lines to show. */
        patch: z.string().nullable(),
        /** Numbers of the added lines that are new since the user's last look. */
        newLines: z.array(z.number()),
      }),
    ),
    /** Pass it as `from` for the rest. Null at the end. */
    next: z.number().nullable(),
  }),
} as const satisfies RouteContract;

/** Unchanged lines around a hunk. */
export const readLinesRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/changes/:changeId/lines',
  query: z.object({
    commit: commitSchema,
    path: z.string().min(1),
    start: numberSchema,
    end: numberSchema,
  }),
  response: z.object({
    lines: z.array(z.string()),
    /** How many lines the file has. */
    total: z.number(),
  }),
} as const satisfies RouteContract;

/** Remembers what the user has seen, for telling later what is new. */
export const lookedAtChangeRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/changes/:changeId/look',
  body: z.object({ commit: commitSchema }),
  response: doneSchema,
} as const satisfies RouteContract;

export const markViewedRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/changes/:changeId/viewed',
  body: z.object({ commit: commitSchema, path: z.string().min(1), viewed: z.boolean() }),
  response: doneSchema,
} as const satisfies RouteContract;

/** Private to the hub. The forge is not told. */
export const markHandledRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/changes/:changeId/handled',
  body: z.object({
    threadId: z.string(),
    /** The newest one the user saw there, or null to take it back. */
    commentId: z.string().nullable(),
  }),
  response: z.object({ unresolved: z.array(z.string()), handled: z.array(z.string()) }),
} as const satisfies RouteContract;
