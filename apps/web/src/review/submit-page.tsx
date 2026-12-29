import {
  continueSubmissionRoute,
  type OpenChange,
  type Remark,
  type ReviewComment,
  readPendingReviewRoute,
  type Submission,
  stopSubmissionRoute,
  submitReviewRoute,
  type Verdict,
} from '@eng/contracts';
import {
  Button,
  ButtonLink,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  Select,
  TextArea,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { CircleMinus, FileText, Pencil, Send, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { markOf } from '../reviews/change-list';
import layout from '../shared/layout.module.css';
import { useWorkspacePage } from '../shell/workspace';
import { useNeighbours } from './change-position';
import { isToCheck } from './collect-notes';
import { describePlace } from './describe-place';
import { Markdown } from './markdown';
import { EditForm, newPlaceFor, RemoveCommentDialog } from './notes';
import { SkippedFindings, SubmissionResult, UnfinishedSubmission } from './submission';
import styles from './submit-page.module.css';
import { TypingContext, useNewTyping, useTyping } from './typing-context';
import { useOpenChange } from './use-open-change';
import { type Remarks, useRemarks } from './use-remarks';
import { typedPlaces } from './use-typed';

const route = '/w/$workspaceId/data/reviews/$changeId/submit';
/** Longer than the hub takes for many comments. It goes on by itself if this page stops waiting. */
const postingMs = 240_000;
const watchMs = 3_000;

const verdicts: { value: Verdict; label: string }[] = [
  { value: 'comment', label: 'Comment only' },
  { value: 'approve', label: 'Approve' },
  { value: 'request_changes', label: 'Ask for changes' },
];

/** Shows exactly what will be posted. This page is the confirmation, so no dialog follows. */
export function SubmitPage() {
  const { changeId } = useParams({ from: route });
  const { list } = useSearch({ from: route });
  const { id: workspaceId, archived } = useWorkspacePage('Review and submit');
  const change = useOpenChange(workspaceId, changeId);
  const typing = useNewTyping(changeId);
  const open = change.query.data;
  const back = (
    <Link
      to="/w/$workspaceId/reviews/$changeId"
      params={{ workspaceId, changeId }}
      search={{ list }}
    />
  );

  return (
    <TypingContext value={typing}>
      <PageHeader
        title="Review and submit"
        detail={open && `${open.change.title}, ${nameOfTarget(open)}`}
        back={{ label: 'Back to the change', link: back }}
      />
      <Loaded query={change.query} label="Loading your review">
        {(loaded) =>
          archived || !loaded.open ? (
            <Panel flush>
              <EmptyState
                title={archived ? 'This workspace is archived' : 'This change is no longer open'}
                action={<ButtonLink link={back}>Back to the change</ButtonLink>}
              >
                Nothing can be posted.
              </EmptyState>
            </Panel>
          ) : (
            <Submitting open={loaded} change={change} />
          )
        }
      </Loaded>
    </TypingContext>
  );
}

function nameOfTarget({ change: { repository, service, number } }: OpenChange): string {
  const forge = service === 'github' ? 'GitHub' : 'GitLab';
  return `${repository} ${markOf(service)}${number} on ${forge}`;
}

interface SubmittingProps {
  open: OpenChange;
  change: ReturnType<typeof useOpenChange>;
}

function Submitting({ open, change }: SubmittingProps) {
  const { workspaceId, changeId } = useParams({ from: route });
  const { list } = useSearch({ from: route });
  const { typed } = useTyping();
  const params = { workspaceId, changeId };
  const pending = useQuery(hubQuery(readPendingReviewRoute, { params }));
  const remarks = useRemarks(workspaceId, changeId, change.edit);
  const { next } = useNeighbours({ changeId, list });
  /** A change that is reviewed can leave the list, and with it goes what came after. */
  const [nextId, setNextId] = useState<string>();
  const [finished, setFinished] = useState<Submission>();
  const { submission } = open;
  const reload = change.query.refetch;
  // Comments may have been written on another device since this one read the change.
  useEffect(() => {
    if (pending.dataUpdatedAt) void reload();
  }, [pending.dataUpdatedAt, reload]);

  const onAnswer = (answer: Submission) => {
    void reload();
    void pending.refetch();
    if (answer.unfinished) return;
    setFinished(answer);
    if (answer.state === 'not_posted') return;
    typed.clear('summary');
    remarks.look.mutate(open.headCommit);
  };
  const submit = useHubMutation(submitReviewRoute, onAnswer, postingMs);
  const resume = useHubMutation(continueSubmissionRoute, onAnswer, postingMs);
  const stop = useHubMutation(stopSubmissionRoute, onAnswer, postingMs);

  // The hub may still be posting what this page, or another device, stopped waiting for.
  const isSending = submission?.state === 'sending' && !submit.isPending && !resume.isPending;
  useEffect(() => {
    if (!isSending) return;
    const timer = setInterval(() => void reload(), watchMs);
    return () => clearInterval(timer);
  }, [isSending, reload]);

  if (submission?.unfinished && !submit.isPending) {
    const target = { params: { ...params, submissionId: submission.id } };
    return (
      <UnfinishedSubmission
        submission={submission}
        target={nameOfTarget(open)}
        problem={(resume.error ?? stop.error)?.message}
        continuing={resume.isPending}
        stopping={stop.isPending}
        onContinue={() => resume.mutate(target)}
        onStop={() => stop.mutate(target)}
      />
    );
  }

  if (finished && finished.state !== 'not_posted') {
    return (
      <SubmissionResult submission={finished} remarks={open.remarks} target={nameOfTarget(open)}>
        {nextId && (
          <ButtonLink
            variant="main"
            link={
              <Link
                to="/w/$workspaceId/reviews/$changeId"
                params={{ workspaceId, changeId: nextId }}
                search={{ list }}
              />
            }
          >
            Go to the next change
          </ButtonLink>
        )}
        {finished.state === 'partly_posted' && (
          <Button onClick={() => setFinished(undefined)}>See what is left</Button>
        )}
        <ButtonLink
          link={<Link to="/w/$workspaceId/reviews" params={{ workspaceId }} search={{ list }} />}
        >
          Back to reviews
        </ButtonLink>
      </SubmissionResult>
    );
  }

  const refusals = new Map(
    (finished?.state === 'not_posted' ? finished.comments : [])
      .filter(
        (comment): comment is typeof comment & { reason: string } =>
          comment.state === 'refused' && comment.reason !== null,
      )
      .map(({ remarkId, body, reason }) => [remarkId, { body, reason }]),
  );

  return (
    <>
      {change.arrived && (
        <Notice
          kind="warning"
          title="New commits arrived"
          action={
            <Button
              onClick={() => {
                change.showArrived();
                void pending.refetch();
              }}
            >
              Use the new version
            </Button>
          }
        >
          Comments on lines that changed need a new place before they can be posted.
        </Notice>
      )}
      {finished?.problem && (
        <Notice
          kind={finished.skipped.length > 0 && finished.comments.length === 0 ? 'warning' : 'error'}
          title={finished.problem}
        />
      )}
      {finished && finished.skipped.length > 0 && (
        <SkippedFindings skipped={finished.skipped} remarks={open.remarks} />
      )}
      <Loaded query={pending} label="Loading your comments">
        {({ commit, comments, outdated, counts }) => (
          <PendingReview
            open={open}
            comments={comments}
            outdated={outdated}
            undecided={counts.undecided}
            refusals={refusals}
            remarks={remarks}
            posting={submit.isPending}
            problem={submit.error?.message ?? remarks.problem}
            onPost={(verdict, summary) => {
              setFinished(undefined);
              setNextId(next?.id);
              submit.mutate(
                {
                  params,
                  body: {
                    commit,
                    comments: comments.map(({ remarkId, place, body }) => ({
                      remarkId,
                      place,
                      body,
                    })),
                    verdict,
                    summary,
                  },
                },
                {
                  onError() {
                    void pending.refetch();
                    void reload();
                    void change.refresh();
                  },
                },
              );
            }}
          />
        )}
      </Loaded>
    </>
  );
}

interface PendingReviewProps {
  open: OpenChange;
  comments: (ReviewComment & { mayBePosted: boolean })[];
  outdated: string[];
  undecided: number;
  refusals: ReadonlyMap<string, { body: string; reason: string }>;
  remarks: Remarks;
  posting: boolean;
  problem: string | undefined;
  onPost: (verdict: Verdict, summary: string) => void;
}

function PendingReview({
  open,
  comments,
  outdated,
  undecided,
  refusals,
  remarks,
  posting,
  problem,
  onPost,
}: PendingReviewProps) {
  const { typed } = useTyping();
  const [verdict, setVerdict] = useState<Verdict>('comment');
  const summary = typed.typed.summary ?? '';
  const isMine = open.change.mine;
  const find = (id: string) => open.remarks.find((remark) => remark.id === id);
  const fileOf = ({ place }: ReviewComment) =>
    open.files.findIndex(({ path }) => place.kind !== 'change' && path === place.path);
  const lineOf = ({ place }: ReviewComment) => (place.kind === 'lines' ? place.end : 0);
  const sorted = comments.toSorted((a, b) => fileOf(a) - fileOf(b) || lineOf(a) - lineOf(b));
  const groups = Object.entries(
    Object.groupBy(sorted, ({ place }) =>
      place.kind === 'change' ? 'The change as a whole' : place.path,
    ),
  );
  const writing =
    typedPlaces(Object.keys(typed.typed), open.headCommit).length +
    comments.filter(({ remarkId }) => typed.typed[`remark:${remarkId}`] !== undefined).length;
  const needsSummary = verdict === 'request_changes' && summary.trim() === '';
  const isEmpty = comments.length === 0 && verdict === 'comment' && summary.trim() === '';

  return (
    <>
      {undecided > 0 && (
        <Notice
          kind="info"
          title={
            undecided === 1
              ? '1 finding is undecided and will not be posted'
              : `${undecided} findings are undecided and will not be posted`
          }
        />
      )}
      {writing > 0 && (
        <Notice
          kind="warning"
          title={
            writing === 1
              ? 'You are still writing 1 comment'
              : `You are still writing ${writing} comments`
          }
        >
          What you have not saved is not posted. It stays in this browser.
        </Notice>
      )}
      {outdated.length > 0 && (
        <Panel title="Not posted, because the code changed">
          {outdated.map((id) => {
            const remark = find(id);
            return (
              remark && <OutdatedRemark key={id} remark={remark} open={open} remarks={remarks} />
            );
          })}
        </Panel>
      )}
      {comments.length === 0 && (
        <Panel flush>
          <EmptyState title="No comments to post">
            Accept a finding or comment on a line, or post only a verdict.
          </EmptyState>
        </Panel>
      )}
      {groups.map(([name, group = []]) => (
        <Panel key={name} title={name}>
          {group.map((comment) => {
            const refused = refusals.get(comment.remarkId);
            return (
              <CommentToPost
                key={comment.remarkId}
                comment={comment}
                remark={find(comment.remarkId)}
                refusal={refused?.body === comment.body ? refused.reason : undefined}
                remarks={remarks}
                fixed={posting}
              />
            );
          })}
        </Panel>
      ))}
      <Panel title="Verdict">
        <div className={styles.verdict}>
          <Select
            label={isMine ? 'Verdict on your own change' : 'Your verdict'}
            hint={isMine ? 'You can only comment on your own change.' : undefined}
            options={isMine ? verdicts.slice(0, 1) : verdicts}
            value={verdict}
            onChange={setVerdict}
            disabled={posting}
          />
          <TextArea
            label={verdict === 'request_changes' ? 'Summary' : 'Summary, if you want one'}
            hint={needsSummary ? 'Say what has to change.' : undefined}
            value={summary}
            maxLength={60_000}
            disabled={posting}
            onChange={(event) => typed.set('summary', event.target.value)}
          />
          {problem && <Notice kind="error" title={problem} />}
          <p className={layout.muted}>Goes to {nameOfTarget(open)}, where others can read it.</p>
          <Button
            variant="main"
            icon={Send}
            pending={posting}
            disabled={isEmpty || needsSummary}
            onClick={() => onPost(verdict, summary.trim())}
          >
            {nameAction(verdict, comments.length)}
          </Button>
        </div>
      </Panel>
    </>
  );
}

function nameAction(verdict: Verdict, count: number): string {
  const comments = count === 1 ? '1 comment' : `${count} comments`;
  if (verdict === 'approve') return count === 0 ? 'Approve' : `Approve and post ${comments}`;
  if (verdict === 'request_changes') {
    return count === 0 ? 'Ask for changes' : `Ask for changes and post ${comments}`;
  }
  return count === 0 ? 'Post the summary' : `Post ${comments}`;
}

interface CommentToPostProps {
  comment: ReviewComment & { mayBePosted: boolean };
  remark: Remark | undefined;
  refusal: string | undefined;
  remarks: Remarks;
  fixed: boolean;
}

function CommentToPost({ comment, remark, refusal, remarks, fixed }: CommentToPostProps) {
  const { typed, start } = useTyping();
  const name = `remark:${comment.remarkId}`;
  const isEditing = remark && typed.typed[name] !== undefined;
  return (
    <div className={styles.comment}>
      {comment.place.kind === 'lines' && (
        <p className={layout.muted}>{describePlace(comment.place)}</p>
      )}
      {refusal && <Notice kind="error" title={refusal} />}
      {comment.mayBePosted && (
        <Notice kind="warning" title="This may already be posted">
          It was sent once and could not be found afterwards. Posting it again may repeat it.
        </Notice>
      )}
      {remark && isToCheck(remark) && (
        <Notice kind="warning" title={`${remark.fix?.by} says that this is fixed`}>
          It is still posted, unless you leave it out or close it as fixed in the review.
        </Notice>
      )}
      {isEditing ? (
        <EditForm remark={remark} remarks={remarks} />
      ) : (
        <Markdown>{comment.body}</Markdown>
      )}
      {remark && !isEditing && !fixed && (
        <div className={layout.actions}>
          <Button icon={Pencil} onClick={() => start(name, remark.text)}>
            Edit
          </Button>
          <TakeOut remark={remark} remarks={remarks} />
        </div>
      )}
    </div>
  );
}

/** A finding goes back to undecided. A comment of the user's own would be gone, so that asks. */
function TakeOut({ remark, remarks }: { remark: Remark; remarks: Remarks }) {
  const [asking, setAsking] = useState(false);
  if (remark.author === 'ai') {
    return (
      <Button
        icon={CircleMinus}
        onClick={() => remarks.change.mutate({ remark, decision: 'undecided' })}
      >
        Leave out
      </Button>
    );
  }
  return (
    <>
      <Button variant="danger" icon={Trash2} onClick={() => setAsking(true)}>
        Remove
      </Button>
      <RemoveCommentDialog
        comment={remark}
        open={asking}
        onOpenChange={setAsking}
        remove={remarks.remove}
      />
    </>
  );
}

interface OutdatedRemarkProps {
  remark: Remark;
  open: OpenChange;
  remarks: Remarks;
}

function OutdatedRemark({ remark, open, remarks }: OutdatedRemarkProps) {
  const { label, place } = newPlaceFor(remark, open);
  const was = remark.place.kind === 'change' ? '' : `${remark.place.path}, `;
  return (
    <div className={styles.comment}>
      <p className={layout.muted}>
        Was on {was}
        {describePlace(remark.place).toLowerCase()}
      </p>
      <Markdown>{remark.text}</Markdown>
      <div className={layout.actions}>
        <Button icon={FileText} onClick={() => remarks.change.mutate({ remark, place })}>
          {label}
        </Button>
        <TakeOut remark={remark} remarks={remarks} />
      </div>
    </div>
  );
}
