import type { Remark, Submission } from '@eng/contracts';
import { Button, ConfirmDialog, ExternalLink, Notice, Panel, StatusMark } from '@eng/ui';
import { CircleStop, Send } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import layout from '../shared/layout.module.css';
import { describePlace } from './describe-place';
import { Markdown } from './markdown';
import styles from './submit-page.module.css';

const states = {
  waiting: <StatusMark kind="idle">Not posted</StatusMark>,
  posted: <StatusMark kind="success">Posted</StatusMark>,
  refused: <StatusMark kind="failure">Refused</StatusMark>,
  unconfirmed: <StatusMark kind="attention">May be posted</StatusMark>,
};

const count = (number: number) => (number === 1 ? '1 comment' : `${number} comments`);

const countPosted = ({ comments }: Submission) =>
  comments.filter(({ state }) => state === 'posted').length;

const verdictNames = {
  comment: '',
  approve: 'your approval',
  request_changes: 'your request for changes',
} as const;

function partlyPostedTitle(
  submission: Submission,
  target: string,
  { finished }: { finished: boolean },
): string {
  const { comments, verdict, summary } = submission;
  const posted = countPosted(submission);
  const verdictName = verdictNames[verdict];
  const state = finished ? 'was not recorded' : 'is not recorded yet';
  if (posted === comments.length && verdictName) {
    if (comments.length > 0) {
      return `Posted ${count(posted)} to ${target}, but ${verdictName} ${state}`;
    }
    if (summary) {
      return `Posted your summary to ${target}, but ${verdictName} ${state}`;
    }
    const label = verdict === 'approve' ? 'Your approval' : 'Your request for changes';
    return `${label} ${state} on ${target}`;
  }
  if (comments.length === 0 && summary) {
    return `Your review is only partly posted to ${target}`;
  }
  return `${posted} of ${count(comments.length)} posted to ${target}`;
}

interface UnfinishedSubmissionProps {
  submission: Submission;
  target: string;
  problem: string | undefined;
  continuing: boolean;
  stopping: boolean;
  onContinue: () => void;
  onStop: () => void;
}

/** Part of a review is on the forge, or may be. The user decides what happens with the rest. */
export function UnfinishedSubmission({
  submission,
  target,
  problem,
  continuing,
  stopping,
  onContinue,
  onStop,
}: UnfinishedSubmissionProps) {
  const [asking, setAsking] = useState(false);
  const isSending = submission.state === 'sending' || continuing;
  const title = {
    sending: `Posting your review to ${target}`,
    interrupted: 'It is not certain what was posted',
    partly_posted: partlyPostedTitle(submission, target, { finished: false }),
    not_posted: 'Nothing was posted yet',
    posted: 'Everything is posted',
  }[isSending ? 'sending' : submission.state];

  return (
    <>
      <Notice kind={isSending ? 'info' : 'warning'} title={title}>
        {isSending
          ? 'You can leave this page. The hub goes on.'
          : `${submission.problem ?? ''} Continuing first finds out what arrived, and posts only the rest.`}
      </Notice>
      {problem && <Notice kind="error" title={problem} />}
      <CommentStates submission={submission} />
      {!isSending && (
        <div className={layout.actions}>
          <Button variant="main" icon={Send} disabled={stopping} onClick={onContinue}>
            Post the rest
          </Button>
          <Button variant="danger" icon={CircleStop} onClick={() => setAsking(true)}>
            Stop here
          </Button>
        </div>
      )}
      <ConfirmDialog
        title="Stop posting this review?"
        open={asking}
        onOpenChange={setAsking}
        confirm={{ label: 'Stop posting', icon: CircleStop, danger: true }}
        pending={stopping}
        problem={problem}
        onConfirm={onStop}
      >
        <p>
          What is already on {target} stays there. The other comments go back to your pending
          review, where you can change them.
        </p>
      </ConfirmDialog>
    </>
  );
}

interface SubmissionResultProps {
  submission: Submission;
  remarks: readonly Remark[];
  target: string;
  /** Where to go from here. */
  children: ReactNode;
}

export function SubmissionResult({ submission, remarks, target, children }: SubmissionResultProps) {
  const { state, comments, skipped, problem, verdict } = submission;
  const posted = countPosted(submission);
  const postedWhat =
    comments.length > 0 ? count(posted) : verdict === 'comment' ? 'your summary' : 'your verdict';
  return (
    <>
      <Notice
        kind={state === 'posted' ? 'info' : 'warning'}
        title={
          state === 'posted'
            ? `Posted ${postedWhat} to ${target}`
            : partlyPostedTitle(submission, target, { finished: true })
        }
      >
        {problem}
      </Notice>
      <SkippedFindings skipped={skipped} remarks={remarks} />
      <div className={layout.actions}>{children}</div>
      <CommentStates submission={submission} />
    </>
  );
}

interface SkippedFindingsProps {
  skipped: Submission['skipped'];
  remarks: readonly Remark[];
}

export function SkippedFindings({ skipped, remarks }: SkippedFindingsProps) {
  if (skipped.length === 0) return null;
  const title =
    skipped.length === 1
      ? '1 finding left out because someone else commented'
      : `${skipped.length} findings left out because someone else commented`;
  return (
    <Panel title={title}>
      {skipped.map(({ remarkId, commentAuthor, commentUrl }) => {
        const remark = remarks.find((candidate) => candidate.id === remarkId);
        return (
          <div key={remarkId} className={styles.comment}>
            {remark && (
              <p className={layout.muted}>
                {remark.place.kind !== 'change' && `${remark.place.path}, `}
                {describePlace(remark.place).toLowerCase()}
              </p>
            )}
            {remark && <Markdown>{remark.text}</Markdown>}
            <p className={layout.muted}>
              {commentAuthor} commented on the same lines meanwhile.{' '}
              <ExternalLink href={commentUrl}>Read that comment</ExternalLink>
            </p>
          </div>
        );
      })}
    </Panel>
  );
}

function CommentStates({ submission: { comments, summary } }: { submission: Submission }) {
  if (comments.length === 0 && !summary) return null;
  return (
    <Panel title="Your review">
      {summary && (
        <div className={styles.comment}>
          <p className={layout.muted}>Summary</p>
          <Markdown>{summary}</Markdown>
        </div>
      )}
      {comments.map(({ remarkId, place, body, state, url, reason }) => (
        <div key={remarkId} className={styles.comment}>
          <p className={styles.state}>
            {states[state]}
            <span className={layout.muted}>
              {place.kind !== 'change' && `${place.path}, `}
              {describePlace(place).toLowerCase()}
            </span>
            {url && <ExternalLink href={url}>Open</ExternalLink>}
          </p>
          <Markdown>{body}</Markdown>
          {reason && <p className={layout.muted}>{reason}</p>}
        </div>
      ))}
    </Panel>
  );
}
