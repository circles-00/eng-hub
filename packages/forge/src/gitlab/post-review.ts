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
import { readEveryPage } from './api';
import { identityOf, positionSchema, toPosition } from './position';

// Comments are saved as drafts, which only the user can see, then published together. GitLab does
// not say afterwards which draft became which comment, so they are recognised by place and text.

const summaryId = 'summary';

const progressSchema = z.object({
  /** The newest comment there was before. Everything we publish gets a higher ID. */
  lastNoteId: z.number(),
  publishing: z.boolean(),
});

type Progress = z.infer<typeof progressSchema>;

const draftSchema = z.object({
  id: z.number(),
  note: z.string(),
  position: positionSchema.nullish(),
});

type Draft = z.infer<typeof draftSchema>;

export const noteSchema = z.object({
  id: z.number(),
  body: z.string(),
  created_at: z.string(),
  system: z.boolean(),
  resolvable: z.boolean().optional(),
  resolved: z.boolean().nullish(),
  author: z.object({ username: z.string() }),
  position: positionSchema.nullish(),
});

interface Context {
  http: Http;
  ref: ChangeRef;
  url: string;
  me: string;
  /** How long GitLab may take to show what it has just published. */
  settleMs: number;
}

const quickAction = /^\s*\/[a-z_]+(\s|$)/m;

export async function postGitlabReview(
  context: Context,
  review: ReviewToPost,
  { progress, saveProgress }: Posting,
): Promise<PostingResult> {
  const notes = notesOf(review);
  const earlier = progress && progressSchema.parse(progress);
  if (notes.length === 0) {
    if (!earlier?.publishing) saveProgress({ lastNoteId: 0, publishing: true });
    return giveVerdict(context, review, {});
  }
  if (earlier?.publishing) return publish(context, review, notes, earlier, { isAgain: true });

  const commands = notes.filter(({ body }) => quickAction.test(body));
  if (commands.length > 0) return refuseCommands(review, commands);

  const cleared = await removeDrafts(context, notes, { isOurs: earlier !== undefined });
  if (!cleared.ok) {
    return earlier ? interrupted(review, cleared.problem) : notPosted(review, cleared.problem);
  }
  const last = await newestNoteId(context);
  if (!last.ok) return notPosted(review, last.problem);
  const started: Progress = { lastNoteId: last.value, publishing: false };
  saveProgress(started);

  const refusals: Record<string, CommentResult> = {};
  for (const note of notes) {
    const created = await createDraft(context, review, note);
    if (created.ok) continue;
    const { kind, message } = created.problem;
    if (!isDefinite(created.problem) || kind === 'rate_limited') {
      return interrupted(review, created.problem);
    }
    if (kind !== 'refused') return undo(context, review, notes, created.problem);
    refusals[note.id] = { state: 'refused', reason: message };
  }
  if (Object.keys(refusals).length > 0) {
    const message = 'GitLab refused some of the comments, so nothing was posted.';
    return undo(context, review, notes, { kind: 'refused', message }, refusals);
  }

  // A request that seemed lost may have been carried out late and left a copy.
  const drafts = await readDrafts(context);
  if (!drafts.ok) return interrupted(review, drafts.problem);
  const { missing, others } = compare(notes, drafts.value);
  if (missing.length > 0 || others.length > 0) {
    return interrupted(review, {
      kind: 'unexpected',
      message: 'Your unpublished comments on GitLab changed while the hub was posting.',
    });
  }
  const publishing = { ...started, publishing: true };
  saveProgress(publishing);
  return publish(context, review, notes, publishing, { isAgain: false });
}

export async function stopGitlabReview(
  context: Context,
  review: ReviewToPost,
  progress: PostingProgress,
): Promise<PostingResult> {
  const notes = notesOf(review);
  const { publishing, lastNoteId } = progressSchema.parse(progress);
  if (notes.length === 0) {
    if (!publishing) return notPosted(review, stopped);
    const recorded = await hasVerdict(context, review.verdict);
    if (!recorded.ok) return interrupted(review, recorded.problem);
    return recorded.value
      ? { outcome: 'posted', comments: {}, problem: null }
      : notPosted(review, stopped);
  }
  const removed = await deleteOurDrafts(context, notes);
  if (!removed.ok) return interrupted(review, removed.problem);
  if (!publishing) return notPosted(review, stopped);

  const found = await compareWithGitlab(context, notes, lastNoteId);
  if (!found.ok) return interrupted(review, found.problem);
  const results = Object.fromEntries(
    Object.entries(found.value.results).map(([id, result]) => {
      const isRemoved = result.state === 'unconfirmed' && removed.value.has(id);
      return [id, isRemoved ? ({ state: 'waiting' } as const) : result];
    }),
  );
  const comments = commentsOnly(review, results);
  const states = Object.values(results).map(({ state }) => state);
  if (states.every((state) => state === 'waiting')) return notPosted(review, stopped);
  if (!states.includes('waiting')) {
    const recorded = await hasVerdict(context, review.verdict);
    if (!recorded.ok) return interrupted(review, recorded.problem);
    if (recorded.value) return { outcome: 'posted', comments, problem: null };
  }
  return { outcome: 'partly_posted', comments, problem: { ...stopped, message: stoppedHalfway } };
}

const stoppedHalfway = 'Posting was stopped after some of the review was published.';

/** Gives the comments whose drafts were removed. */
async function deleteOurDrafts(
  context: Context,
  notes: CommentToPost[],
): Promise<ForgeResult<Set<string>>> {
  const drafts = await readDrafts(context);
  if (!drafts.ok) return drafts;
  const { missing } = compare(notes, drafts.value);
  const ours = new Set(notes.map(identityOfNote));
  for (const { id, note, position } of drafts.value) {
    if (!ours.has(identityOf(note, position))) continue;
    const removed = await deleteDraft(context, id);
    if (!removed.ok) return removed;
  }
  const missingIds = new Set(missing.map(({ id }) => id));
  return { ok: true, value: new Set(notes.flatMap(({ id }) => (missingIds.has(id) ? [] : id))) };
}

/** The summary is one more comment to GitLab. */
function notesOf({ comments, summary }: ReviewToPost): CommentToPost[] {
  if (!summary) return comments;
  return [...comments, { id: summaryId, place: { kind: 'change' }, body: summary }];
}

function refuseCommands(review: ReviewToPost, commands: CommentToPost[]): PostingResult {
  const reason =
    'A line starts with a slash and a word, which GitLab would run as a command. Reword it.';
  const isSummary = commands.every(({ id }) => id === summaryId);
  return notPosted(
    review,
    {
      kind: 'refused',
      message: isSummary ? `Summary: ${reason}` : 'Some comments contain GitLab commands.',
    },
    eachComment(commands, () => ({ state: 'refused', reason })),
  );
}

async function publish(
  context: Context,
  review: ReviewToPost,
  notes: CommentToPost[],
  { lastNoteId }: Progress,
  { isAgain }: { isAgain: boolean },
): Promise<PostingResult> {
  const { http, url } = context;
  if (isAgain) {
    const before = await compareWithGitlab(context, notes, lastNoteId);
    if (!before.ok) return interrupted(review, before.problem);
    if (before.value.foreign > 0) return interrupted(review, unfinished);
    for (const { id } of before.value.surplus) {
      const removed = await deleteDraft(context, id);
      if (!removed.ok) return interrupted(review, removed.problem);
    }
    if (before.value.waiting === 0) return giveVerdict(context, review, before.value.results);
  }

  const sent = await http.send({
    method: 'POST',
    path: `${url}/draft_notes/bulk_publish`,
    json: { reviewer_state: reviewerState(review) },
  });
  if (!sent.ok && !isDefinite(sent.problem)) return interrupted(review, sent.problem);

  let after = await compareWithGitlab(context, notes, lastNoteId);
  if (after.ok && sent.ok && !after.value.isComplete) {
    await Bun.sleep(context.settleMs);
    after = await compareWithGitlab(context, notes, lastNoteId);
  }
  if (!after.ok) return interrupted(review, after.problem);
  const { results, waiting, published } = after.value;
  if (!sent.ok && published === 0) return undo(context, review, notes, sent.problem);
  if (waiting > 0) {
    const problem = sent.ok
      ? ({ kind: 'unexpected', message: 'GitLab published only some of the comments.' } as const)
      : sent.problem;
    return { outcome: 'partly_posted', comments: commentsOnly(review, results), problem };
  }
  return giveVerdict(context, review, results);
}

/** Nobody has seen anything yet, so the user can change the review and start over. */
async function undo(
  context: Context,
  review: ReviewToPost,
  notes: CommentToPost[],
  problem: ForgeProblem,
  refusals?: Record<string, CommentResult>,
): Promise<PostingResult> {
  const removed = await removeDrafts(context, notes, { isOurs: true });
  return removed.ok ? notPosted(review, problem, refusals) : interrupted(review, removed.problem);
}

function reviewerState({ verdict }: ReviewToPost) {
  return verdict === 'request_changes' ? 'requested_changes' : 'reviewed';
}

/** Runs once every comment is out. Both verdicts are looked up first, as they may be there already. */
async function giveVerdict(
  context: Context,
  review: ReviewToPost,
  results: Record<string, CommentResult>,
): Promise<PostingResult> {
  const given =
    review.verdict === 'approve'
      ? await approve(context, review.commits.head)
      : review.verdict === 'request_changes'
        ? await requestChanges(context, review)
        : ({ ok: true, value: null } as const);
  const comments = commentsOnly(review, results);
  if (given.ok) return { outcome: 'posted', comments, problem: null };
  const isAnythingPosted = notesOf(review).length > 0;
  if (isAnythingPosted) return { outcome: 'partly_posted', comments, problem: given.problem };
  return isDefinite(given.problem)
    ? notPosted(review, given.problem)
    : interrupted(review, given.problem);
}

async function isApproved({ http, url, me }: Context): Promise<ForgeResult<boolean>> {
  const schema = z.object({
    approved_by: z.array(z.object({ user: z.object({ username: z.string() }) })),
  });
  const read = await http.read(schema, { path: `${url}/approvals` });
  if (!read.ok) return read;
  return { ok: true, value: read.value.value.approved_by.some(({ user }) => user.username === me) };
}

async function isChangesRequested({ http, url, me }: Context): Promise<ForgeResult<boolean>> {
  const schema = z.array(z.object({ user: z.object({ username: z.string() }), state: z.string() }));
  const read = await http.read(schema, { path: `${url}/reviewers` });
  if (!read.ok) return read;
  const mine = read.value.value.find(({ user }) => user.username === me);
  return { ok: true, value: mine?.state === 'requested_changes' };
}

function hasVerdict(
  context: Context,
  verdict: ReviewToPost['verdict'],
): Promise<ForgeResult<boolean>> {
  if (verdict === 'approve') return isApproved(context);
  if (verdict === 'request_changes') return isChangesRequested(context);
  return Promise.resolve({ ok: true, value: true });
}

async function approve(context: Context, sha: string): Promise<ForgeResult<null>> {
  const before = await isApproved(context);
  if (!before.ok) return before;
  if (before.value) return { ok: true, value: null };
  // GitLab refuses this when the code is no longer what was reviewed.
  const { http, url } = context;
  const sent = await http.send({ method: 'POST', path: `${url}/approve`, json: { sha } });
  return sent.ok ? { ok: true, value: null } : sent;
}

async function requestChanges(context: Context, review: ReviewToPost): Promise<ForgeResult<null>> {
  const before = await isChangesRequested(context);
  if (!before.ok) return before;
  if (before.value) return { ok: true, value: null };

  const { http, url } = context;
  const sent = await http.send({
    method: 'POST',
    path: `${url}/draft_notes/bulk_publish`,
    json: { reviewer_state: reviewerState(review), ids: [] },
  });
  if (!sent.ok) return sent;
  const after = await isChangesRequested(context);
  if (!after.ok) return after;
  if (after.value) return { ok: true, value: null };
  return {
    ok: false,
    problem: {
      kind: 'refused',
      message:
        'GitLab did not record the request for changes. That needs GitLab Premium, and you must be a reviewer who may approve.',
    },
  };
}

const unfinished: ForgeProblem = {
  kind: 'refused',
  message:
    'You have unpublished comments on this change on GitLab. Publish or delete them there first.',
};

async function removeDrafts(
  context: Context,
  notes: CommentToPost[],
  { isOurs }: { isOurs: boolean },
): Promise<ForgeResult<null>> {
  const drafts = await readDrafts(context);
  if (!drafts.ok) return drafts;
  const ours = new Set(notes.map(identityOfNote));
  if (drafts.value.some((draft) => !isOurs || !ours.has(identityOf(draft.note, draft.position)))) {
    return { ok: false, problem: unfinished };
  }
  for (const { id } of drafts.value) {
    const removed = await deleteDraft(context, id);
    if (!removed.ok) return removed;
  }
  return { ok: true, value: null };
}

function readDrafts({ http, url }: Context): Promise<ForgeResult<Draft[]>> {
  return readEveryPage(http, draftSchema, `${url}/draft_notes`);
}

async function deleteDraft({ http, url }: Context, id: number): Promise<ForgeResult<null>> {
  const answer = await http.send({ method: 'DELETE', path: `${url}/draft_notes/${id}` });
  // Gone is what was wanted.
  if (answer.ok || answer.problem.kind === 'not_found') return { ok: true, value: null };
  return answer;
}

async function createDraft(
  { http, url }: Context,
  { commits }: ReviewToPost,
  note: CommentToPost,
): Promise<ForgeResult<unknown>> {
  return http.send({
    method: 'POST',
    path: `${url}/draft_notes`,
    json: { note: note.body, position: toPosition(note, commits) },
  });
}

async function newestNoteId({ http, url }: Context): Promise<ForgeResult<number>> {
  const read = await http.read(z.array(z.object({ id: z.number() })), {
    path: `${url}/notes`,
    query: { sort: 'desc', order_by: 'created_at', per_page: '100' },
  });
  if (!read.ok) return read;
  return { ok: true, value: Math.max(0, ...read.value.value.map(({ id }) => id)) };
}

function identityOfNote(note: CommentToPost): string {
  // The commits don't matter to it.
  return identityOf(note.body, toPosition(note, { base: '', start: '', head: '' }));
}

/** Pairs each comment with one draft that has its place and text. */
function compare(notes: CommentToPost[], drafts: Draft[]) {
  const left = [...drafts];
  const missing = notes.filter((note) => {
    const wanted = identityOfNote(note);
    const index = left.findIndex((draft) => identityOf(draft.note, draft.position) === wanted);
    if (index === -1) return true;
    left.splice(index, 1);
    return false;
  });
  return { missing, others: left };
}

/** Finds out what became of each comment after publishing was started. */
async function compareWithGitlab(context: Context, notes: CommentToPost[], lastNoteId: number) {
  const drafts = await readDrafts(context);
  if (!drafts.ok) return drafts;
  const { http, url, ref, me } = context;
  const discussions = await readEveryPage(
    http,
    z.object({ notes: z.array(noteSchema) }),
    `${url}/discussions`,
  );
  if (!discussions.ok) return discussions;
  const publishedNotes = discussions.value
    .flatMap((discussion) => discussion.notes)
    .filter((note) => note.id > lastNoteId && !note.system && note.author.username === me);

  const results: Record<string, CommentResult> = {};
  const notPublished = notes.filter((note) => {
    const wanted = identityOfNote(note);
    const index = publishedNotes.findIndex(
      ({ body, position }) => identityOf(body, position) === wanted,
    );
    const [found] = index === -1 ? [] : publishedNotes.splice(index, 1);
    if (found) results[note.id] = { state: 'posted', url: noteUrl(http, ref, found.id) };
    return !found;
  });
  const { missing, others } = compare(notPublished, drafts.value);
  for (const { id } of notPublished) results[id] = { state: 'waiting' };
  for (const { id } of missing) results[id] = { state: 'unconfirmed' };

  const ours = new Set(notes.map(identityOfNote));
  const surplus = others.filter(({ note, position }) => ours.has(identityOf(note, position)));
  return {
    ok: true,
    value: {
      results,
      published: notes.length - notPublished.length,
      waiting: notPublished.length - missing.length,
      isComplete: notPublished.length === 0,
      surplus,
      foreign: others.length - surplus.length,
    },
  } as const;
}

export function noteUrl({ baseUrl }: Http, { repository, number }: ChangeRef, id: number): string {
  return `${baseUrl}/${repository}/-/merge_requests/${number}#note_${id}`;
}

function commentsOnly(review: ReviewToPost, results: Record<string, CommentResult>) {
  return eachComment(review.comments, ({ id }) => results[id] ?? { state: 'waiting' });
}
