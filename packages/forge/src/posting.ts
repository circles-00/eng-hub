import type {
  CommentResult,
  CommentToPost,
  ForgeProblem,
  PostingResult,
  ReviewToPost,
} from '@eng/core';

export const stopped: ForgeProblem = {
  kind: 'refused',
  message: 'Posting was stopped before anything was published.',
};

export function eachComment(
  comments: CommentToPost[],
  resultOf: (comment: CommentToPost) => CommentResult,
): PostingResult['comments'] {
  return Object.fromEntries(comments.map((comment) => [comment.id, resultOf(comment)]));
}

export function notPosted(
  { comments }: ReviewToPost,
  problem: ForgeProblem,
  results: PostingResult['comments'] = {},
): PostingResult {
  // Nothing was published, so only what the forge objected to is worth keeping.
  const refusals = eachComment(comments, ({ id }) => {
    const result = results[id];
    return result?.state === 'refused' ? result : { state: 'waiting' };
  });
  return { outcome: 'not_posted', comments: refusals, problem };
}

export function interrupted({ comments }: ReviewToPost, problem: ForgeProblem): PostingResult {
  return {
    outcome: 'interrupted',
    comments: eachComment(comments, () => ({ state: 'waiting' })),
    problem,
  };
}
