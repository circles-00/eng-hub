import type { Submission } from '@eng/contracts';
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
  const posted = countPosted(submission);
  const title = {
    sending: `Posting your review to ${target}`,
    interrupted: 'It is not certain what was posted',
    partly_posted: `${posted} of ${count(submission.comments.length)} posted to ${target}`,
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
  target: string;
  /** Where to go from here. */
  children: ReactNode;
}

export function SubmissionResult({ submission, target, children }: SubmissionResultProps) {
  const { state, comments, skipped, problem } = submission;
  const posted = countPosted(submission);
  return (
    <>
      <Notice
        kind={state === 'posted' ? 'info' : 'warning'}
        title={
          state === 'posted'
            ? `Posted ${comments.length === 0 ? 'your verdict' : count(posted)} to ${target}`
            : `${posted} of ${count(comments.length)} posted to ${target}`
        }
      >
        {problem}
      </Notice>
      {skipped.map(({ remarkId, commentAuthor, commentUrl }) => (
        <Notice key={remarkId} kind="info" title="One finding was left out">
          {commentAuthor} commented on the same lines meanwhile.{' '}
          <ExternalLink href={commentUrl}>Read that comment</ExternalLink>
        </Notice>
      ))}
      <div className={layout.actions}>{children}</div>
      <CommentStates submission={submission} />
    </>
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
