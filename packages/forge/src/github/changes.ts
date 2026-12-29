import type { ForgeChange } from '@eng/core';
import { z } from 'zod';
import type { GraphqlError } from './graphql';

// GitHub counts every list in full before it runs a query, up to 500,000 in all, and this one is
// inside two others. The search leaves only names like the user's.
const reviewer = `requestedReviewer {
  __typename
  ... on User { login }
  ... on Team { combinedSlug members(first: 20, query: $me) { nodes { login } } }
}`;

/** Needs `$me`, the user's login. */
export const changeFields = `fragment ChangeFields on PullRequest {
  number title url createdAt updatedAt isDraft viewerDidAuthor
  author { login }
  repository { nameWithOwner }
  headRefName baseRefName headRefOid isCrossRepository
  additions deletions changedFiles
  statusCheckRollup { state }
  mergeable reviewDecision
  latestOpinionatedReviews(first: 30) { nodes { state author { login } } }
  reviewRequests(first: 50) { nodes { ${reviewer} } }
  timelineItems(last: 50, itemTypes: [REVIEW_REQUESTED_EVENT]) {
    nodes { ... on ReviewRequestedEvent { createdAt ${reviewer} } }
  }
  reviews(last: 1, author: $me, states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]) {
    nodes { commit { oid } }
  }
}`;

const reviewerSchema = z
  .object({
    __typename: z.string(),
    login: z.string().optional(),
    combinedSlug: z.string().optional(),
    // Null when the token may not read who is in a team.
    members: z.object({ nodes: z.array(z.object({ login: z.string() }).nullable()) }).nullish(),
  })
  .nullable();

type Reviewer = z.infer<typeof reviewerSchema>;

export const changeSchema = z.object({
  number: z.number(),
  title: z.string(),
  url: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  isDraft: z.boolean(),
  viewerDidAuthor: z.boolean(),
  // Null when the account was deleted.
  author: z.object({ login: z.string() }).nullable(),
  repository: z.object({ nameWithOwner: z.string() }),
  headRefName: z.string(),
  baseRefName: z.string(),
  headRefOid: z.string(),
  isCrossRepository: z.boolean(),
  additions: z.number(),
  deletions: z.number(),
  changedFiles: z.number(),
  statusCheckRollup: z.object({ state: z.string() }).nullable(),
  mergeable: z.string(),
  // Null where no review is required.
  reviewDecision: z.string().nullable(),
  latestOpinionatedReviews: z
    .object({
      nodes: z.array(
        z
          .object({ state: z.string(), author: z.object({ login: z.string() }).nullable() })
          .nullable(),
      ),
    })
    .nullable(),
  reviewRequests: z
    .object({ nodes: z.array(z.object({ requestedReviewer: reviewerSchema }).nullable()) })
    .nullable(),
  timelineItems: z.object({
    nodes: z.array(
      z.object({ createdAt: z.string(), requestedReviewer: reviewerSchema }).nullable(),
    ),
  }),
  reviews: z
    .object({
      nodes: z.array(z.object({ commit: z.object({ oid: z.string() }).nullable() }).nullable()),
    })
    .nullable(),
});

export type GithubChange = z.infer<typeof changeSchema>;

const checksByState: Record<string, ForgeChange['checks']> = {
  SUCCESS: 'passed',
  FAILURE: 'failed',
  ERROR: 'failed',
  PENDING: 'running',
  EXPECTED: 'running',
};

const conflictsByState: Record<string, boolean> = { CONFLICTING: true, MERGEABLE: false };

interface Context {
  me: string;
  /** GitHub found this change by the user's own review requests, even if it can't show them. */
  isRequested?: boolean;
  /** Whether GitHub refused to show the checks. */
  checksRefused: boolean;
}

export function toForgeChange(change: GithubChange, context: Context): ForgeChange {
  const [review] = change.reviews?.nodes ?? [];
  const state = change.statusCheckRollup?.state;
  return {
    repository: change.repository.nameWithOwner,
    number: change.number,
    title: change.title,
    author: change.author?.login ?? 'ghost',
    url: change.url,
    createdAt: utc(change.createdAt),
    updatedAt: utc(change.updatedAt),
    draft: change.isDraft,
    sourceBranch: change.headRefName,
    targetBranch: change.baseRefName,
    headCommit: change.headRefOid,
    fromFork: change.isCrossRepository,
    size: {
      files: change.changedFiles,
      additions: change.additions,
      deletions: change.deletions,
    },
    checks:
      state === undefined
        ? context.checksRefused
          ? 'unknown'
          : 'none'
        : (checksByState[state] ?? 'unknown'),
    conflicts: conflictsByState[change.mergeable] ?? null,
    changesRequested: changesRequestedIn(change),
    approvals: {
      by: (change.latestOpinionatedReviews?.nodes ?? []).flatMap((review) =>
        review?.state === 'APPROVED' ? [review.author?.login ?? 'ghost'] : [],
      ),
      enough: change.reviewDecision !== 'REVIEW_REQUIRED',
    },
    mine: change.viewerDidAuthor,
    request: requestIn(change, context),
    reviewed: review ? { commit: review.commit?.oid ?? null } : null,
  };
}

/** A request for changes stands until its reviewer approves, or someone dismisses it. */
function changesRequestedIn(change: GithubChange): ForgeChange['changesRequested'] {
  const asked = change.reviewRequests?.nodes.map((node) => node?.requestedReviewer?.login) ?? [];
  return (change.latestOpinionatedReviews?.nodes ?? []).flatMap((review) => {
    if (review?.state !== 'CHANGES_REQUESTED') return [];
    const by = review.author?.login ?? 'ghost';
    return [{ by, askedAgain: asked.some((login) => sameLogin(login, by)) }];
  });
}

function requestIn(change: GithubChange, { me, isRequested }: Context): ForgeChange['request'] {
  const isMe = (reviewer: Reviewer) => sameLogin(reviewer?.login, me);
  const isMyTeam = (reviewer: Reviewer) =>
    reviewer?.members?.nodes.some((member) => sameLogin(member?.login, me)) ?? false;

  const requested = change.reviewRequests?.nodes.map((node) => node?.requestedReviewer ?? null);
  const groups = (requested ?? [])
    .filter(isMyTeam)
    .flatMap((reviewer) => reviewer?.combinedSlug ?? []);
  if (!isRequested && groups.length === 0 && !requested?.some(isMe)) return null;

  const events = change.timelineItems.nodes.filter((event) => event !== null);
  const latest =
    events.findLast(
      ({ requestedReviewer }) => isMe(requestedReviewer) || isMyTeam(requestedReviewer),
    ) ?? events.at(-1);
  return { at: utc(latest?.createdAt ?? change.createdAt), groups };
}

/** The changes in a list of nodes, whose place in the answer is `path`. */
export function readNodes(
  nodes: (GithubChange | null)[],
  path: string,
  errors: GraphqlError[],
  context: Omit<Context, 'checksRefused'>,
): ForgeChange[] {
  const refused = new Set(errors.map((error) => error.path?.join('.')));
  return nodes.flatMap((node, index) =>
    node
      ? [
          toForgeChange(node, {
            ...context,
            checksRefused: refused.has(`${path}.${index}.statusCheckRollup`),
          }),
        ]
      : [],
  );
}

function sameLogin(login: string | undefined, me: string): boolean {
  return login?.toLowerCase() === me.toLowerCase();
}

export function utc(time: string): string {
  return new Date(time).toISOString();
}
