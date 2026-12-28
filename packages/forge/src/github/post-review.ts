import type {
  ChangeRef,
  CommentResult,
  CommentToPost,
  ForgeProblem,
  ForgeResult,
  Posting,
  PostingProgress,
  PostingResult,
  ReviewToPost,
} from '@eng/core';
import { z } from 'zod';
import { type Http, isDefinite } from '../http';
import { eachComment, interrupted, notPosted, stopped } from '../posting';
import { askGithub, problemOf } from './graphql';

// A review is built as a pending one, which only the user can see, and then submitted in one step.
// GitHub allows one pending review per person and change, and a submitted review can't be deleted.
// Together that always tells whether an unanswered request was carried out.

const commentsPerRequest = 20;

const progressSchema = z.object({ reviewId: z.string().nullable(), submitting: z.boolean() });

const events = {
  comment: 'COMMENT',
  approve: 'APPROVE',
  request_changes: 'REQUEST_CHANGES',
} as const;

const pendingSchema = z.object({
  repository: z.object({
    pullRequest: z.object({
      id: z.string(),
      reviews: z.object({
        nodes: z.array(
          z.object({
            id: z.string(),
            body: z.string(),
            comments: z.object({ totalCount: z.number() }),
          }),
        ),
      }),
    }),
  }),
});

const pendingQuery = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id
      reviews(first: 1, states: [PENDING]) { nodes { id body comments { totalCount } } }
    }
  }
}`;

const submittedSchema = z.object({
  node: z.object({ state: z.string().optional() }).nullable(),
});

const unfinished: ForgeProblem = {
  kind: 'refused',
  message:
    'You have an unfinished review of this change on GitHub. Submit or discard it there first.',
};

export async function postGithubReview(
  { http, pauseMs }: { http: Http; pauseMs: number },
  ref: ChangeRef,
  review: ReviewToPost,
  { progress, saveProgress }: Posting,
): Promise<PostingResult> {
  const earlier = progress && progressSchema.parse(progress);
  if (earlier?.submitting && earlier.reviewId) {
    const submitted = await isSubmitted(http, earlier.reviewId);
    if (!submitted.ok) return interrupted(review, submitted.problem);
    if (submitted.value) return posted(review, {});
  }

  const cleared = await removePending(http, ref, earlier?.reviewId ?? null);
  if (!cleared.ok) {
    return earlier ? interrupted(review, cleared.problem) : notPosted(review, cleared.problem);
  }

  saveProgress({ reviewId: null, submitting: false });
  const started = await startReview(http, cleared.value, review.commits.head);
  if (!started.ok) {
    return isDefinite(started.problem)
      ? notPosted(review, started.problem)
      : interrupted(review, started.problem);
  }
  const reviewId = started.value;
  saveProgress({ reviewId, submitting: false });

  const placed = review.comments.filter(({ place }) => place.kind !== 'change');
  const added = await addComments({ http, pauseMs }, reviewId, placed);
  if (!added.ok) return interrupted(review, added.problem);
  if (Object.values(added.value).some(({ state }) => state === 'refused')) {
    const message = 'GitHub refused some of the comments, so nothing was posted.';
    return undo(http, reviewId, review, { kind: 'refused', message }, added.value);
  }

  saveProgress({ reviewId, submitting: true });
  const submitted = await submitReview(http, reviewId, review);
  if (submitted.ok) return posted(review, added.value);
  return isDefinite(submitted.problem)
    ? undo(http, reviewId, review, submitted.problem)
    : interrupted(review, submitted.problem);
}

/** Nobody has seen anything yet, so the user can change the review and start over. */
async function undo(
  http: Http,
  reviewId: string,
  review: ReviewToPost,
  problem: ForgeProblem,
  results?: Record<string, CommentResult>,
): Promise<PostingResult> {
  const removed = await deleteReview(http, reviewId);
  return removed.ok ? notPosted(review, problem, results) : interrupted(review, removed.problem);
}

export async function stopGithubReview(
  http: Http,
  ref: ChangeRef,
  review: ReviewToPost,
  progress: PostingProgress,
): Promise<PostingResult> {
  const { reviewId, submitting } = progressSchema.parse(progress);
  if (submitting && reviewId) {
    const submitted = await isSubmitted(http, reviewId);
    if (!submitted.ok) return interrupted(review, submitted.problem);
    if (submitted.value) return posted(review, {});
  }
  const cleared = await removePending(http, ref, reviewId);
  return cleared.ok ? notPosted(review, stopped) : interrupted(review, cleared.problem);
}

function posted(review: ReviewToPost, results: Record<string, CommentResult>): PostingResult {
  return {
    outcome: 'posted',
    comments: eachComment(
      review.comments,
      ({ id }) => results[id] ?? { state: 'posted', url: null },
    ),
    problem: null,
  };
}

/** Gives the change's own ID, once the user has no pending review of it any more. */
async function removePending(
  http: Http,
  ref: ChangeRef,
  ours: string | null,
): Promise<ForgeResult<string>> {
  const [owner, name] = ref.repository.split('/');
  const read = await askGithub(http, pendingSchema, pendingQuery, {
    owner,
    name,
    number: ref.number,
  });
  if (!read.ok) return read;
  const { id, reviews } = read.value.data.repository.pullRequest;
  const [pending] = reviews.nodes;
  if (pending) {
    // One of ours whose creation was never confirmed is still empty.
    const isEmpty = pending.body === '' && pending.comments.totalCount === 0;
    if (pending.id !== ours && !isEmpty) return { ok: false, problem: unfinished };
    const removed = await deleteReview(http, pending.id);
    if (!removed.ok) return removed;
  }
  return { ok: true, value: id };
}

async function isSubmitted(http: Http, reviewId: string): Promise<ForgeResult<boolean>> {
  const read = await askGithub(
    http,
    submittedSchema,
    'query($id: ID!) { node(id: $id) { ... on PullRequestReview { state } } }',
    { id: reviewId },
  );
  if (!read.ok) return read;
  const { node } = read.value.data;
  const [error] = read.value.errors;
  if (!node && error && error.type !== 'NOT_FOUND') {
    return { ok: false, problem: problemOf(http, error) };
  }
  return { ok: true, value: node?.state !== undefined && node.state !== 'PENDING' };
}

async function startReview(
  http: Http,
  pullRequestId: string,
  commitOID: string,
): Promise<ForgeResult<string>> {
  const answer = await askGithub(
    http,
    z.object({
      addPullRequestReview: z.object({ pullRequestReview: z.object({ id: z.string() }) }),
    }),
    `mutation($input: AddPullRequestReviewInput!) {
      addPullRequestReview(input: $input) { pullRequestReview { id } }
    }`,
    { input: { pullRequestId, commitOID } },
  );
  if (!answer.ok) return answer;
  return { ok: true, value: answer.value.data.addPullRequestReview.pullRequestReview.id };
}

const threadsSchema = z.record(
  z.string(),
  z
    .object({
      thread: z
        .object({
          comments: z.object({ nodes: z.array(z.object({ url: z.string() }).nullable()) }),
        })
        .nullable(),
    })
    .nullable(),
);

/** Several per request, because GitHub limits requests that write. Each succeeds or fails alone. */
async function addComments(
  { http, pauseMs }: { http: Http; pauseMs: number },
  reviewId: string,
  comments: CommentToPost[],
): Promise<ForgeResult<Record<string, CommentResult>>> {
  const results: Record<string, CommentResult> = {};
  for (let from = 0; from < comments.length; from += commentsPerRequest) {
    await Bun.sleep(pauseMs);
    const batch = comments.slice(from, from + commentsPerRequest);
    const names = batch.map((_, index) => `comment${index}`);
    const answer = await askGithub(
      http,
      threadsSchema,
      `mutation(${names.map((name) => `$${name}: AddPullRequestReviewThreadInput!`).join(', ')}) {
        ${names
          .map(
            (name) => `${name}: addPullRequestReviewThread(input: $${name}) {
              thread { comments(first: 1) { nodes { url } } }
            }`,
          )
          .join('\n')}
      }`,
      Object.fromEntries(
        batch.map((comment, index) => [`comment${index}`, threadInput(reviewId, comment)]),
      ),
    );
    if (!answer.ok) return answer;
    const { data, errors } = answer.value;
    for (const [index, { id }] of batch.entries()) {
      const name = `comment${index}`;
      const thread = data[name]?.thread;
      const error = errors.find(({ path }) => path?.[0] === name);
      if (error) {
        const problem = problemOf(http, error);
        if (!isDefinite(problem)) return { ok: false, problem };
        results[id] = { state: 'refused', reason: problem.message };
      } else if (thread) {
        results[id] = { state: 'posted', url: thread.comments.nodes[0]?.url ?? null };
      } else {
        results[id] = { state: 'refused', reason: 'GitHub could not place this comment.' };
      }
    }
  }
  return { ok: true, value: results };
}

const sides = { old: 'LEFT', new: 'RIGHT' } as const;

function threadInput(pullRequestReviewId: string, { place, body }: CommentToPost) {
  if (place.kind === 'change') {
    throw new Error('GitHub takes comments on the whole change as the text of the review');
  }
  if (place.kind === 'file') {
    return { pullRequestReviewId, path: place.path, subjectType: 'FILE', body };
  }
  const { path, side, start, end } = place;
  const isRange = start[side] !== end[side];
  return {
    pullRequestReviewId,
    path,
    subjectType: 'LINE',
    line: end[side],
    side: sides[side],
    ...(isRange ? { startLine: start[side], startSide: sides[side] } : {}),
    body,
  };
}

async function submitReview(
  http: Http,
  pullRequestReviewId: string,
  { verdict, summary, comments }: ReviewToPost,
): Promise<ForgeResult<unknown>> {
  const onChange = comments.filter(({ place }) => place.kind === 'change');
  const body = [summary, ...onChange.map((comment) => comment.body)].filter(Boolean).join('\n\n');
  return askGithub(
    http,
    z.object({
      submitPullRequestReview: z.object({ pullRequestReview: z.object({ id: z.string() }) }),
    }),
    `mutation($input: SubmitPullRequestReviewInput!) {
      submitPullRequestReview(input: $input) { pullRequestReview { id } }
    }`,
    { input: { pullRequestReviewId, event: events[verdict], ...(body ? { body } : {}) } },
  );
}

async function deleteReview(
  http: Http,
  pullRequestReviewId: string,
): Promise<ForgeResult<unknown>> {
  return askGithub(
    http,
    z.object({ deletePullRequestReview: z.object({ clientMutationId: z.string().nullable() }) }),
    `mutation($input: DeletePullRequestReviewInput!) {
      deletePullRequestReview(input: $input) { clientMutationId }
    }`,
    { input: { pullRequestReviewId } },
  );
}
