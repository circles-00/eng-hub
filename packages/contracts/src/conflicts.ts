import { z } from 'zod';
import { longestPrompt, threadIdsSchema } from './agents';
import { doneSchema } from './done';
import type { RouteContract } from './route';

const branchPlaceSchema = z.object({
  /** Where the branch of the change is checked out. Null when it gets a new worktree. */
  folder: z.string().nullable(),
  branch: z.string(),
  /** How many commits the branch there is behind its remote. It gets them first. */
  behind: z.number(),
  /** How many commits there are not on the remote yet. */
  ahead: z.number(),
  /** For comments: one of the user's that is on the branch already, and can get them as well. */
  agent: z.object({ id: z.string(), title: z.string() }).nullable(),
});

export type BranchPlace = z.infer<typeof branchPlaceSchema>;

/** Where an agent would work on the branch of a change. Refused when something could be lost. */
export const readBranchPlaceRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/changes/:changeId/branch-place',
  query: z.object({ machineId: z.string(), for: z.enum(['conflicts', 'comments']) }),
  response: branchPlaceSchema,
  slow: true,
} as const satisfies RouteContract;

const conflictFixSchema = z.object({
  agentId: z.string(),
  branch: z.string(),
  /** How far the merge is, by what git says. Null when that can't be read. */
  merge: z
    .object({
      /** On the right branch, with nothing of the merge under way. */
      isCommitted: z.boolean(),
      /** Begun and not committed. */
      isUnderWay: z.boolean(),
      isPushed: z.boolean(),
      /** What pushes it. Null while there is nothing to push. */
      pushCommand: z.string().nullable(),
      /** Commits from before the merge are gone from the branch. */
      isRewritten: z.boolean(),
      /** The folder has another branch now, or none. */
      isElsewhere: z.boolean(),
      /** Files that git still calls unmerged. */
      unmerged: z.array(z.string()),
      /** Files with conflict markers that were not there before. */
      withMarkers: z.array(z.string()),
      /** How many files have changes that are in no commit. */
      uncommitted: z.number(),
    })
    .nullable(),
  /** In the agent's own words, so untrusted. Null when it wrote none, or that can't be read. */
  summary: z.string().nullable(),
  /** Why something of this can't be read. */
  problem: z.string().nullable(),
});

export type ConflictFix = z.infer<typeof conflictFixSchema>;

/** What the last agent on the conflicts of a change did. Null when there is none. */
export const readConflictFixRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/changes/:changeId/conflict-fix',
  response: z.object({ fix: conflictFixSchema.nullable() }),
  slow: true,
} as const satisfies RouteContract;

const commentFixSchema = z.object({
  agentId: z.string(),
  branch: z.string(),
  /** What git says. Null while the agent has no folder, and when that can't be read. */
  work: z
    .object({
      /** There are commits since the agent began. */
      hasCommits: z.boolean(),
      isPushed: z.boolean(),
      /** What pushes them. Null while there is nothing to push. */
      pushCommand: z.string().nullable(),
      /** The folder has another branch now, or none. */
      isElsewhere: z.boolean(),
      /** How many files have changes that are in no commit. */
      uncommitted: z.number(),
    })
    .nullable(),
  /** Why something of this can't be read. */
  problem: z.string().nullable(),
});

export type CommentFix = z.infer<typeof commentFixSchema>;

/** What the last agent on the comments of a change did. Null when there is none. */
export const readCommentFixRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/changes/:changeId/comment-fix',
  response: z.object({ fix: commentFixSchema.nullable() }),
  slow: true,
} as const satisfies RouteContract;

/** Gives the comments to an agent that is on the branch already. */
export const sendCommentsRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/changes/:changeId/send-comments',
  body: z.object({
    agentId: z.string(),
    threadIds: threadIdsSchema,
    text: z.string().min(1).max(longestPrompt),
    promptId: z.uuid(),
  }),
  response: doneSchema,
  slow: true,
} as const satisfies RouteContract;
