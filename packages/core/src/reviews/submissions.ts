import type { ForgeName, Place, ReviewComment, Submission, Verdict } from '@eng/contracts';
import { findLine, parseHunks } from '@eng/diff';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type {
  ChangeRef,
  Forge,
  ForgeFile,
  ForgeThread,
  OpenForge,
  PostedPlace,
  PostingResult,
} from '../ports/forge';
import type { StoredChange, StoredRemark, StoredSubmission } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { fromForge, openAccount } from './account';
import { findChange, latestSubmission } from './change-state';
import { postedText } from './remarks';
import { findDiff } from './versions';

const forgeNames: Record<ForgeName, string> = { github: 'GitHub', gitlab: 'GitLab' };

/** Exactly what submitting would post now. */
export function readPendingReview(workspace: WorkspaceContext, changeId: string) {
  const change = findChange(workspace, changeId);
  if (!change.ok) return change;
  const commit = workspace.details.find(changeId)?.detail.headCommit;
  if (!commit) return refused('conflict', 'Open the change first.');
  const unsent = workspace.remarks.listFor(changeId).filter(({ posted }) => !posted);
  const accepted = unsent.filter(({ decision }) => decision === 'accepted');
  const count = (wanted: StoredRemark['decision']) =>
    unsent.filter(({ decision }) => decision === wanted).length;
  return done({
    commit,
    comments: accepted
      .filter(({ outdated }) => !outdated)
      .map((remark) => ({
        remarkId: remark.id,
        place: remark.place,
        body: postedText(remark),
        mayBePosted: remark.mayBePosted,
      })),
    outdated: accepted.filter(({ outdated }) => outdated).map(({ id }) => id),
    counts: {
      accepted: accepted.length,
      dismissed: count('dismissed'),
      undecided: count('undecided'),
    },
  });
}

interface SubmitRequest {
  commit: string;
  comments: ReviewComment[];
  verdict: Verdict;
  summary: string;
}

export type ReviewSubmitter = ReturnType<typeof createReviewSubmitter>;

/**
 * Posts reviews. Every step is saved before it is taken, so that after a crash or a lost answer the
 * user can continue without anything being posted twice. Only the user starts or continues it.
 */
export function createReviewSubmitter({
  openForge,
  clock,
}: {
  openForge: OpenForge;
  clock: Clock;
}) {
  /** Changes with a request under way in this process. After a crash there are none. */
  const busy = new WeakMap<WorkspaceContext, Set<string>>();

  async function alone<Value>(
    workspace: WorkspaceContext,
    changeId: string,
    work: () => Promise<Result<Value>>,
  ): Promise<Result<Value>> {
    const changes = busy.get(workspace) ?? new Set<string>();
    busy.set(workspace, changes);
    if (changes.has(changeId)) return refused('conflict', 'This review is being posted right now.');
    changes.add(changeId);
    try {
      return await work();
    } finally {
      changes.delete(changeId);
    }
  }

  async function submit(
    workspace: WorkspaceContext,
    changeId: string,
    request: SubmitRequest,
  ): Promise<Result<Submission>> {
    const change = findChange(workspace, changeId);
    if (!change.ok) return change;
    if (latestSubmission(workspace, changeId)?.unfinished) {
      return refused('conflict', 'An earlier review of this change is unfinished.');
    }
    const checked = checkRequest(workspace, changeId, request);
    if (!checked.ok) return checked;
    const forge = openAccount(workspace, openForge, change.value.connectionId);
    if (!forge.ok) return forge;

    const ref = refOf(change.value);
    const [now, threads] = await Promise.all([
      forge.value.readChange(ref),
      forge.value.readThreads(ref),
    ]);
    if (!now.ok) return fromForge(now.problem);
    if (!threads.ok) return fromForge(threads.problem);
    if (!now.value.open) return refused('conflict', 'This change is no longer open.');
    if (now.value.headCommit !== request.commit) return codeChanged();
    // The user may have gone on editing while the forge was answering.
    const again = checkRequest(workspace, changeId, request);
    if (!again.ok) return again;

    const details = workspace.details.find(changeId);
    const files = findDiff(workspace, changeId, request.commit)?.files;
    if (!details || !files) return codeChanged();
    const skipped = findRaisedByOthers(workspace, request.comments, {
      before: details.threads,
      now: threads.value,
    });
    const isSkipped = (id: string) => skipped.some(({ remarkId }) => remarkId === id);
    const comments = request.comments.filter(({ remarkId }) => !isSkipped(remarkId));
    const { baseCommit, startCommit, headCommit } = now.value;
    const { verdict, summary } = request;
    const submission: StoredSubmission = {
      id: newId(),
      changeId,
      state: 'sending',
      unfinished: true,
      verdict,
      summary,
      comments: comments.map((comment) => ({
        ...comment,
        state: 'waiting',
        url: null,
        reason: null,
      })),
      skipped,
      problem: null,
      startedAt: clock.now().toISOString(),
      review: {
        commits: { base: baseCommit, start: startCommit, head: headCommit },
        verdict,
        summary,
        comments: comments.map(({ remarkId, place, body }) => ({
          id: remarkId,
          place: toPostedPlace(files, place),
          body,
        })),
      },
      progress: null,
    };
    const unacceptSkipped = () => {
      for (const { remarkId } of skipped) {
        const remark = workspace.remarks.find(remarkId);
        if (remark && remark.author === 'ai' && remark.decision === 'accepted') {
          workspace.remarks.save({ ...remark, decision: 'undecided' });
        }
      }
    };
    if (comments.length === 0 && !summary && verdict === 'comment') {
      const problem = 'Someone else has commented on all of these lines meanwhile.';
      const nothing = { ...submission, state: 'not_posted', unfinished: false, problem } as const;
      workspace.atomically(() => {
        workspace.details.save({ ...details, threads: threads.value });
        unacceptSkipped();
        workspace.submissions.save(nothing);
      });
      return done(toSubmission(nothing));
    }
    workspace.atomically(() => {
      // From now on the user has been told about these comments.
      workspace.details.save({ ...details, threads: threads.value });
      unacceptSkipped();
      workspace.submissions.save(submission);
      workspace.audit.record('review_sending', describe(change.value, forge.value, submission));
    });
    return send(workspace, change.value, forge.value, submission);
  }

  /** Continues a submission, or ends it with what is there. */
  async function resume(
    workspace: WorkspaceContext,
    changeId: string,
    submissionId: string,
    { isStopping }: { isStopping: boolean },
  ): Promise<Result<Submission>> {
    const change = findChange(workspace, changeId);
    if (!change.ok) return change;
    const submission = workspace.submissions.find(submissionId);
    if (submission?.changeId !== changeId) {
      return refused('not_found', 'This review does not exist on this change.');
    }
    if (!submission.unfinished) return done(toSubmission(submission));
    const forge = openAccount(workspace, openForge, change.value.connectionId);
    if (!forge.ok) return forge;
    if (isStopping) return stop(workspace, change.value, forge.value, submission, null);

    const now = await forge.value.readChange(refOf(change.value));
    if (!now.ok) return fromForge(now.problem);
    if (now.value.headCommit !== submission.review.commits.head) {
      const problem =
        'The code changed while the review was being posted, so the rest was not sent.';
      return stop(workspace, change.value, forge.value, submission, problem);
    }
    const sending = { ...submission, state: 'sending' } as const;
    workspace.atomically(() => {
      workspace.submissions.save(sending);
      workspace.audit.record('review_sending', describe(change.value, forge.value, submission));
    });
    return send(workspace, change.value, forge.value, sending);
  }

  async function send(
    workspace: WorkspaceContext,
    change: StoredChange,
    forge: Forge,
    submission: StoredSubmission,
  ): Promise<Result<Submission>> {
    let progress = submission.progress;
    const result = await forge.postReview(refOf(change), submission.review, {
      progress: progress ?? undefined,
      saveProgress(saved) {
        progress = saved;
        workspace.submissions.save({ ...submission, progress });
      },
    });
    const isUnfinished = result.outcome === 'interrupted' || result.outcome === 'partly_posted';
    return finish(workspace, change, forge, { ...submission, progress }, result, isUnfinished);
  }

  async function stop(
    workspace: WorkspaceContext,
    change: StoredChange,
    forge: Forge,
    submission: StoredSubmission,
    problem: string | null,
  ): Promise<Result<Submission>> {
    // Without progress nothing was sent.
    const result: PostingResult = submission.progress
      ? await forge.stopReview(refOf(change), submission.review, submission.progress)
      : { outcome: 'not_posted', comments: {}, problem: null };
    const isUnknown = result.outcome === 'interrupted';
    const explained =
      problem && !isUnknown && result.outcome !== 'posted'
        ? { ...result, problem: { kind: 'refused' as const, message: problem } }
        : result;
    return finish(workspace, change, forge, submission, explained, isUnknown);
  }

  function finish(
    workspace: WorkspaceContext,
    change: StoredChange,
    forge: Forge,
    submission: StoredSubmission,
    result: PostingResult,
    unfinished: boolean,
  ): Result<Submission> {
    const at = clock.now().toISOString();
    const after: StoredSubmission = {
      ...submission,
      state: result.outcome,
      unfinished,
      problem: result.problem?.message ?? null,
      comments: submission.comments.map((comment) => {
        const found = result.comments[comment.remarkId] ?? { state: 'waiting' };
        return {
          ...comment,
          state: found.state,
          url: found.state === 'posted' ? found.url : null,
          reason: found.state === 'refused' ? found.reason : null,
        };
      }),
    };
    workspace.atomically(() => {
      workspace.submissions.save(after);
      for (const { remarkId, state, url } of after.comments) {
        const remark = workspace.remarks.find(remarkId);
        if (!remark || remark.posted) continue;
        if (state === 'posted') {
          workspace.remarks.save({ ...remark, posted: { at, url }, mayBePosted: false });
        } else if (state === 'unconfirmed') {
          workspace.remarks.save({ ...remark, mayBePosted: true });
        }
      }
      if (result.outcome === 'posted' || (result.outcome === 'partly_posted' && !unfinished)) {
        markReviewed(workspace, change.id, submission.review.commits.head);
      }
      const actions = {
        posted: 'review_posted',
        partly_posted: 'review_partly_posted',
        not_posted: 'review_not_posted',
        interrupted: 'review_interrupted',
      } as const;
      workspace.audit.record(actions[result.outcome], describe(change, forge, after));
    });
    return done(toSubmission(after));
  }

  return {
    submit: (workspace: WorkspaceContext, changeId: string, request: SubmitRequest) =>
      alone(workspace, changeId, () => submit(workspace, changeId, request)),
    resume: (
      workspace: WorkspaceContext,
      changeId: string,
      submissionId: string,
      options: { isStopping: boolean },
    ) => alone(workspace, changeId, () => resume(workspace, changeId, submissionId, options)),
    /** The state to show: one that was being sent when the hub stopped is not any more. */
    settle(workspace: WorkspaceContext, changeId: string): void {
      const submission = latestSubmission(workspace, changeId);
      if (submission?.state !== 'sending' || busy.get(workspace)?.has(changeId)) return;
      workspace.submissions.save({
        ...submission,
        state: 'interrupted',
        problem: 'The hub stopped while it was posting this review.',
      });
    },
  };
}

function refOf({ listed }: StoredChange): ChangeRef {
  return { repository: listed.repository, number: listed.number };
}

function toSubmission({
  changeId: _,
  review: __,
  progress: ___,
  ...submission
}: StoredSubmission): Submission {
  return submission;
}

function codeChanged() {
  return refused(
    'conflict',
    'The code changed since you reviewed it. Nothing was posted. Reload the change to see what is new.',
  );
}

/** Refuses anything but the exact list that is saved, so nobody posts what they did not see. */
function checkRequest(
  workspace: WorkspaceContext,
  changeId: string,
  { commit, comments, verdict, summary }: SubmitRequest,
): Result<null> {
  const pending = readPendingReview(workspace, changeId);
  if (!pending.ok) return pending;
  if (pending.value.commit !== commit) return codeChanged();
  const describeAll = (list: ReviewComment[]) =>
    list
      .map(({ remarkId, place, body }) => JSON.stringify([remarkId, placeKey(place), body]))
      .sort();
  const saved = describeAll(pending.value.comments);
  const seen = describeAll(comments);
  if (saved.length !== seen.length || saved.some((comment, index) => comment !== seen[index])) {
    return refused(
      'conflict',
      'Your review changed since this list was shown. Nothing was posted. Check the list again.',
    );
  }
  if (verdict === 'request_changes' && !summary) {
    return refused('invalid', 'Say in the summary what has to change.');
  }
  if (verdict === 'comment' && !summary && comments.length === 0) {
    return refused('invalid', 'There is nothing to post yet.');
  }
  return done(null);
}

function placeKey(place: Place) {
  if (place.kind === 'change') return [];
  if (place.kind === 'file') return [place.path];
  return [place.path, place.side, place.start, place.end];
}

/**
 * Findings on lines that someone else has commented on since the user last read the discussion. The
 * user's own comments are always posted, because they wrote those knowingly.
 */
function findRaisedByOthers(
  { remarks }: WorkspaceContext,
  comments: ReviewComment[],
  threads: { before: ForgeThread[]; now: ForgeThread[] },
): Submission['skipped'] {
  const known = new Set(threads.before.flatMap((thread) => thread.comments.map(({ id }) => id)));
  return comments.flatMap(({ remarkId, place }) => {
    if (remarks.find(remarkId)?.author !== 'ai') return [];
    for (const thread of threads.now) {
      if (thread.outdated || !overlaps(place, thread.place)) continue;
      const comment = thread.comments.find(({ id, mine }) => !mine && !known.has(id));
      if (comment) return { remarkId, commentAuthor: comment.author, commentUrl: comment.url };
    }
    return [];
  });
}

function overlaps(a: Place, b: Place): boolean {
  if (a.kind !== 'lines' || b.kind !== 'lines') return false;
  return a.path === b.path && a.side === b.side && a.start <= b.end && b.start <= a.end;
}

function toPostedPlace(files: ForgeFile[], place: Place): PostedPlace {
  if (place.kind === 'change') return place;
  const file = files.find(({ path }) => path === place.path);
  if (!file) throw new Error('A comment that is not outdated is on a file of the diff');
  const { path, oldPath } = file;
  if (place.kind === 'file') return { kind: 'file', path, oldPath };
  const hunks = parseHunks(file.patch ?? '');
  const lineAt = (number: number) => {
    const line = findLine(hunks, place.side, number);
    if (!line) throw new Error('A comment that is not outdated is on a line of the diff');
    return { kind: line.kind, old: line.old, new: line.new };
  };
  return {
    kind: 'lines',
    path,
    oldPath,
    side: place.side,
    start: lineAt(place.start),
    end: lineAt(place.end),
  };
}

/** The lists show it at once, without waiting for the forge to be read again. */
function markReviewed({ changes }: WorkspaceContext, changeId: string, commit: string): void {
  const change = changes.find(changeId);
  if (!change) return;
  changes.save({
    ...change,
    reviewedCommit: commit,
    hidden: null,
    listed: { ...change.listed, request: null, reviewed: { commit } },
  });
}

/** For the audit log: what was sent where. The texts themselves are on the forge. */
function describe(
  { listed }: StoredChange,
  forge: Forge,
  { comments, verdict, summary }: Pick<StoredSubmission, 'comments' | 'verdict' | 'summary'>,
): string {
  const verdicts = { comment: '', approve: 'approval', request_changes: 'request for changes' };
  const posted = comments.filter(({ state }) => state === 'posted').length;
  const total = `${comments.length} ${comments.length === 1 ? 'comment' : 'comments'}`;
  const parts = [posted > 0 && posted < comments.length ? `${posted} of ${total}` : total];
  if (summary) parts.push('summary');
  if (verdicts[verdict]) parts.push(verdicts[verdict]);
  const mark = forge.name === 'github' ? '#' : '!';
  return `${listed.repository} ${mark}${listed.number} on ${forgeNames[forge.name]}: ${parts.join(', ')}`;
}
