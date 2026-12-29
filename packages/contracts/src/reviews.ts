import { z } from 'zod';
import { doneSchema } from './done';
import { verdictSchema } from './forges';
import { placeSchema } from './places';
import type { RouteContract } from './route';

const longestText = 60_000;

const textSchema = z
  .string()
  .max(longestText, 'This is too long to post.')
  .refine((text) => text.trim() !== '', 'Write something first.');

export const severitySchema = z.enum(['critical', 'not_blocking', 'nit']);

export type Severity = z.infer<typeof severitySchema>;

const decisionSchema = z.enum(['undecided', 'accepted', 'dismissed']);
/** Closed because the user accepted a fix. A review that finds it again opens it again. */
const fixedSchema = z.literal('fixed');

/** What an agent or a terminal says about a finding. It never decides anything. */
const claimedFixSchema = z.object({
  /**
   * - `to_check`: it says that this is fixed, and the user has not looked yet.
   * - `accepted`: the user agrees, which closes the finding.
   * - `rejected`: the user says that it isn't fixed.
   * - `found_again`: a review found it once more after the user agreed, which opens it.
   */
  state: z.enum(['to_check', 'accepted', 'rejected', 'found_again']),
  by: z.string(),
  at: z.iso.datetime(),
  note: z.string(),
});

export type ClaimedFix = z.infer<typeof claimedFixSchema>;

/** One thing to say about a change: a finding by AI, or a comment by the user. */
export const remarkSchema = z.object({
  id: z.string(),
  author: z.enum(['ai', 'user']),
  place: placeSchema,
  /** The code it was about changed or left the diff, so `place` is where it was. */
  outdated: z.boolean(),
  /** Null for the user's own comments. */
  severity: severitySchema.nullable(),
  /** What gets posted, after the severity. */
  text: z.string(),
  /** What AI wrote, when the user has edited it. */
  originalText: z.string().nullable(),
  explanation: z.string().nullable(),
  evidence: z.string().nullable(),
  suggestion: z.string().nullable(),
  /** The comment on the forge that this may repeat. */
  possibleDuplicateOf: z.string().nullable(),
  /** The user's own comments are always accepted. */
  decision: z.union([decisionSchema, fixedSchema]),
  posted: z.object({ at: z.iso.datetime(), url: z.string().nullable() }).nullable(),
  /** It was sent once and could not be found afterwards. Posting it again may repeat it. */
  mayBePosted: z.boolean(),
  createdAt: z.iso.datetime(),
  /** Null when nobody says that it is fixed. */
  fix: claimedFixSchema.nullable(),
});

export type Remark = z.infer<typeof remarkSchema>;

const postedSeverities: Record<Severity, string> = {
  critical: '',
  not_blocking: '[not blocking]\n\n\n',
  nit: '[nit]\n\n\n',
};

/** The user is done with it, and it is not posted. */
export const isClosed = ({ decision }: Pick<Remark, 'decision'>): boolean =>
  decision === 'dismissed' || decision === 'fixed';

/** Exactly what GitHub or GitLab gets, following the user's own rules for review comments. */
export function postedText({ severity, text }: Pick<Remark, 'severity' | 'text'>): string {
  return severity ? `${postedSeverities[severity]}${text}` : text;
}

export const addRemarkRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/changes/:changeId/remarks',
  body: z.object({
    /** The commit the user was looking at. */
    commit: z.string(),
    place: placeSchema,
    text: textSchema,
  }),
  response: remarkSchema,
} as const satisfies RouteContract;

export const changeRemarkRoute = {
  method: 'PATCH',
  path: '/api/w/:workspaceId/changes/:changeId/remarks/:remarkId',
  body: z.object({
    text: textSchema.optional(),
    /** Puts it somewhere else, such as an outdated one on the whole file. */
    place: placeSchema.optional(),
    /** For findings only. */
    decision: decisionSchema.optional(),
    /** For findings that someone says are fixed. Accepting closes it, and nothing is posted. */
    fix: z.enum(['accepted', 'rejected']).optional(),
  }),
  response: remarkSchema,
} as const satisfies RouteContract;

/** For the user's own comments. A finding is dismissed instead, so that it doesn't come back. */
export const removeRemarkRoute = {
  method: 'DELETE',
  path: '/api/w/:workspaceId/changes/:changeId/remarks/:remarkId',
  response: doneSchema,
} as const satisfies RouteContract;

const commentToPostSchema = z.object({
  remarkId: z.string(),
  place: placeSchema,
  /** Exactly what will be posted. */
  body: z.string(),
});

export type ReviewComment = z.infer<typeof commentToPostSchema>;

export const submissionSchema = z.object({
  id: z.string(),
  /**
   * - `sending`: the hub is posting it now.
   * - `interrupted`: it is not known what arrived. Continuing finds out and posts the rest.
   * - `partly_posted`: some of it is on the forge.
   * - `not_posted`: nothing is.
   */
  state: z.enum(['sending', 'interrupted', 'partly_posted', 'not_posted', 'posted']),
  /** Whether the user can continue it or stop it. Until then its comments can't be changed. */
  unfinished: z.boolean(),
  verdict: verdictSchema,
  summary: z.string(),
  comments: z.array(
    commentToPostSchema.extend({
      state: z.enum(['waiting', 'posted', 'refused', 'unconfirmed']),
      url: z.string().nullable(),
      /** Why the forge refused it. */
      reason: z.string().nullable(),
    }),
  ),
  /** Findings left out because someone else commented on those lines in the meantime. */
  skipped: z.array(
    z.object({ remarkId: z.string(), commentAuthor: z.string(), commentUrl: z.string() }),
  ),
  problem: z.string().nullable(),
  startedAt: z.iso.datetime(),
});

export type Submission = z.infer<typeof submissionSchema>;

/** Exactly what submitting would post. Sending it back is what submits it. */
export const readPendingReviewRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/changes/:changeId/pending-review',
  response: z.object({
    commit: z.string(),
    comments: z.array(commentToPostSchema.extend({ mayBePosted: z.boolean() })),
    /** Accepted, but the code they are about has changed. They need a new place first. */
    outdated: z.array(z.string()),
    counts: z.object({ accepted: z.number(), dismissed: z.number(), undecided: z.number() }),
  }),
} as const satisfies RouteContract;

export const submitReviewRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/changes/:changeId/submissions',
  body: z.object({
    commit: z.string(),
    comments: z.array(commentToPostSchema).max(500, 'Post at most 500 comments at once.'),
    verdict: verdictSchema,
    summary: z.string().trim().max(longestText, 'This is too long to post.'),
  }),
  response: submissionSchema,
} as const satisfies RouteContract;

/** Finds out what arrived, and posts only the rest. */
export const continueSubmissionRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/changes/:changeId/submissions/:submissionId/continue',
  response: submissionSchema,
} as const satisfies RouteContract;

/** Finds out what arrived, and gives the rest back to the pending review. */
export const stopSubmissionRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/changes/:changeId/submissions/:submissionId/stop',
  response: submissionSchema,
} as const satisfies RouteContract;
