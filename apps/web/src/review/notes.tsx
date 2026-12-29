import {
  type OpenChange,
  postedText,
  type Remark,
  type Severity,
  type Thread,
} from '@eng/contracts';
import { Badge, Button, ConfirmDialog, ExternalLink, StatusMark } from '@eng/ui';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  MessageSquare,
  Pencil,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { FixFinding } from '../agents/fix-finding';
import { formatAgo } from '../shared/format-time';
import layout from '../shared/layout.module.css';
import { isToCheck } from './collect-notes';
import { CommentForm } from './comment-form';
import { describePlace } from './describe-place';
import { followUpOn } from './follow-up-panel';
import { InlineCode, Markdown } from './markdown';
import styles from './notes.module.css';
import { isBeingPosted, useReview } from './review-context';
import type { Note } from './rows';
import { ThreadState } from './thread-actions';
import { useTyping } from './typing-context';
import type { Remarks } from './use-remarks';

const severityMarks: Record<Severity, ReactNode> = {
  critical: <StatusMark kind="failure">Critical</StatusMark>,
  not_blocking: <StatusMark kind="suggestion">Not blocking</StatusMark>,
  nit: <StatusMark kind="note">Nit</StatusMark>,
};

export function SeverityMark({ severity }: { severity: Severity }) {
  return severityMarks[severity];
}

/** One thing said about the code, or being written about it. */
export function NoteCard({ note }: { note: Note }) {
  switch (note.kind) {
    case 'thread':
      return <ThreadCard thread={note.thread} />;
    case 'typed':
      return <NewComment note={note} />;
    case 'remark':
      return note.remark.author === 'ai' ? (
        <FindingCard finding={note.remark} />
      ) : (
        <CommentCard comment={note.remark} />
      );
  }
}

function NewComment({ note }: { note: Note & { kind: 'typed' } }) {
  const { open, remarks, openFollowUp } = useReview();
  const { typed } = useTyping();
  const { id, place, begunOn } = note;
  const canFollowUp = open.aiReview?.canFollowUp === true;
  return (
    <div className={styles.note}>
      <CommentForm
        label={`Comment on ${lowerFirst(describePlace(place))}`}
        hint={
          begunOn &&
          `You began it on ${lowerFirst(describePlace(begunOn))}, before the new commits.`
        }
        name={id}
        save={{
          label: 'Save comment',
          run: (text) => remarks.add.mutateAsync({ commit: open.headCommit, place, text }),
        }}
        extra={
          canFollowUp && (
            <Button
              icon={MessageSquare}
              onClick={() => {
                if ((typed.typed[id] ?? '').trim() === '') typed.clear(id);
                openFollowUp({ kind: 'place', place });
              }}
            >
              Ask follow-up
            </Button>
          )
        }
      />
    </div>
  );
}

const lowerFirst = (text: string) => text.slice(0, 1).toLowerCase() + text.slice(1);

function CommentCard({ comment }: { comment: Remark }) {
  const { open, canEdit, remarks } = useReview();
  const { typed, start } = useTyping();
  const [asking, setAsking] = useState(false);
  const { id, text, posted, mayBePosted } = comment;
  const name = `remark:${id}`;
  const isEditing = typed.typed[name] !== undefined;
  const canChange = canEdit && !posted && !isBeingPosted(open, id);

  return (
    <div className={styles.note}>
      <div className={styles.message} data-mine>
        <p className={styles.author}>
          You
          <Badge>{posted ? 'Posted' : 'Not posted yet'}</Badge>
          <PlaceOf remark={comment} />
        </p>
        {isEditing ? (
          <EditForm remark={comment} remarks={remarks} />
        ) : (
          <>
            <Markdown>{text}</Markdown>
            {mayBePosted && !posted && <MayBePosted />}
            {posted?.url && <OnForge url={posted.url} />}
          </>
        )}
      </div>
      {canChange && !isEditing && (
        <div className={layout.actions}>
          <Button icon={Pencil} onClick={() => start(name, text)}>
            Edit
          </Button>
          {comment.outdated && <PutOnFile remark={comment} />}
          <Button variant="danger" icon={Trash2} onClick={() => setAsking(true)}>
            Remove
          </Button>
        </div>
      )}
      <RemoveCommentDialog
        comment={comment}
        open={asking}
        onOpenChange={setAsking}
        remove={remarks.remove}
      />
    </div>
  );
}

interface RemoveCommentDialogProps {
  comment: Remark;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  remove: Remarks['remove'];
}

export function RemoveCommentDialog({
  comment,
  open,
  onOpenChange,
  remove,
}: RemoveCommentDialogProps) {
  return (
    <ConfirmDialog
      title="Remove this comment?"
      open={open}
      onOpenChange={onOpenChange}
      confirm={{ label: 'Remove comment', icon: Trash2, danger: true }}
      pending={remove.isPending}
      problem={remove.error?.message}
      onConfirm={() => remove.mutate(comment, { onSuccess: () => onOpenChange(false) })}
    >
      <p>It was never posted, and can't be brought back.</p>
      <blockquote className={styles.quote}>{comment.text}</blockquote>
    </ConfirmDialog>
  );
}

/** Gives an outdated remark a place again, so that it can be posted. */
function PutOnFile({ remark }: { remark: Remark }) {
  const { open, remarks } = useReview();
  const { label, place } = newPlaceFor(remark, open);
  return (
    <Button icon={FileText} onClick={() => remarks.change.mutate({ remark, place })}>
      {label}
    </Button>
  );
}

export function newPlaceFor({ place }: Remark, { files }: OpenChange) {
  const isPart = place.kind !== 'change' && files.some(({ path }) => path === place.path);
  return isPart
    ? { label: 'Put it on the whole file', place: { kind: 'file' as const, path: place.path } }
    : { label: 'Put it on the whole change', place: { kind: 'change' as const } };
}

export function EditForm({ remark, remarks }: { remark: Remark; remarks: Remarks }) {
  return (
    <CommentForm
      label={remark.author === 'ai' ? 'Text to post' : 'Comment'}
      name={`remark:${remark.id}`}
      save={{
        label: 'Save changes',
        run: (text) => remarks.change.mutateAsync({ remark, text }),
      }}
    />
  );
}

function FindingCard({ finding }: { finding: Remark }) {
  const { open, canEdit, remarks, activeId, setActive, decide, openFollowUp } = useReview();
  const { typed, start } = useTyping();
  const { id, text, severity, decision, posted } = finding;
  const isOpen = id === activeId;
  const name = `remark:${id}`;
  const isEditing = typed.typed[name] !== undefined;
  const canChange = canEdit && !posted && !isBeingPosted(open, id);
  const existingThread = followUpOn(finding, open.followUps);
  const canFollowUp = open.aiReview?.canFollowUp === true || existingThread !== undefined;
  const hasNotes = [finding.explanation, finding.evidence, finding.suggestion].some(Boolean);
  const Arrow = isOpen ? ChevronDown : ChevronRight;

  return (
    <div className={styles.note} data-active={isOpen || undefined}>
      <button
        type="button"
        className={styles.finding}
        aria-expanded={isOpen}
        onClick={() => setActive(isOpen ? undefined : id)}
      >
        <Arrow size={16} aria-hidden />
        {severity && <SeverityMark severity={severity} />}
        <Badge>AI</Badge>
        {finding.outdated && !isOpen && <Badge>Outdated</Badge>}
        <span className={styles.sentence}>
          <InlineCode>{text}</InlineCode>
        </span>
        <DecisionMark finding={finding} />
      </button>
      {(isOpen || isEditing) && (
        <div className={styles.details}>
          <PlaceOf remark={finding} />
          <ClaimedFix finding={finding} canCheck={canChange} />
          {isEditing ? (
            <EditForm remark={finding} remarks={remarks} />
          ) : (
            <>
              <div>
                <p className={styles.label}>
                  {posted ? 'Posted comment' : 'Comment to post if you accept it'}
                </p>
                <div className={styles.toPost}>
                  <Markdown>{postedText(finding)}</Markdown>
                </div>
              </div>
              {hasNotes && <p className={styles.label}>Only you see what is below.</p>}
              <Detail title="Why" text={finding.explanation} />
              <Detail title="Evidence" text={finding.evidence} />
              <Detail title="Suggestion" text={finding.suggestion} />
              <Detail title="May repeat" text={finding.possibleDuplicateOf} />
              <Detail title="Before you edited it" text={finding.originalText} />
              {finding.mayBePosted && !posted && <MayBePosted />}
              {posted?.url && <OnForge url={posted.url} />}
            </>
          )}
          {!isEditing && (
            <div className={layout.actions}>
              {canChange && (
                <>
                  <Button
                    variant={isToCheck(finding) ? 'normal' : 'approve'}
                    icon={Check}
                    onClick={() => decide(finding, 'accepted')}
                  >
                    {decision === 'accepted'
                      ? 'Undo accept'
                      : isToCheck(finding)
                        ? 'Accept for posting'
                        : 'Accept'}
                  </Button>
                  {decision === 'fixed' && (
                    <Button
                      icon={Undo2}
                      onClick={() =>
                        remarks.change.mutate({ remark: finding, decision: 'undecided' })
                      }
                    >
                      Open it again
                    </Button>
                  )}
                  {decision === 'dismissed' ? (
                    <Button icon={Undo2} onClick={() => decide(finding, 'dismissed')}>
                      Undo dismiss
                    </Button>
                  ) : (
                    <Button variant="danger" icon={X} onClick={() => decide(finding, 'dismissed')}>
                      Dismiss
                    </Button>
                  )}
                  <Button icon={Pencil} onClick={() => start(name, text)}>
                    Edit
                  </Button>
                  {finding.outdated && <PutOnFile remark={finding} />}
                </>
              )}
              {canFollowUp && (
                <Button
                  icon={MessageSquare}
                  onClick={() => openFollowUp({ kind: 'finding', remark: finding })}
                >
                  {existingThread && existingThread.messages.length > 0
                    ? `Follow-up (${existingThread.messages.length})`
                    : 'Ask follow-up'}
                </Button>
              )}
              <FixFinding changeId={open.change.id} finding={finding} canStart={canEdit} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function DecisionMark({ finding }: { finding: Remark }) {
  const { decision, posted } = finding;
  if (posted) return <StatusMark kind="success">Posted</StatusMark>;
  if (isToCheck(finding)) {
    return (
      <>
        {decision === 'accepted' && <StatusMark kind="success">Accepted</StatusMark>}
        <StatusMark kind="attention">Fixed, please check</StatusMark>
      </>
    );
  }
  if (decision === 'fixed') return <StatusMark kind="success">Fixed</StatusMark>;
  if (decision === 'undecided' && finding.fix?.state === 'found_again') {
    return <StatusMark kind="attention">Found again</StatusMark>;
  }
  if (decision === 'accepted') return <StatusMark kind="success">Accepted</StatusMark>;
  if (decision === 'dismissed') return <StatusMark kind="off">Dismissed</StatusMark>;
  return null;
}

const fixWords: Record<NonNullable<Remark['fix']>['state'], (by: string) => string> = {
  to_check: (by) => `${by} says that this is fixed`,
  accepted: (by) => `You accepted the fix of ${by}`,
  rejected: (by) => `You said that ${by} did not fix this`,
  found_again: (by) => `Found again after you accepted its fix, by ${by}`,
};

/** What an agent or a terminal says it did about a finding, and what the user says to that. */
function ClaimedFix({ finding, canCheck }: { finding: Remark; canCheck: boolean }) {
  const { checkFix } = useReview();
  const { fix } = finding;
  if (!fix) return null;
  return (
    <section className={styles.message} aria-label="Its fix">
      <p className={styles.author}>
        {fixWords[fix.state](fix.by)}
        <time dateTime={fix.at}>{formatAgo(fix.at)}</time>
      </p>
      <p className={styles.plain}>{fix.note}</p>
      {canCheck && isToCheck(finding) && (
        <div className={layout.actions}>
          <Button variant="approve" icon={Check} onClick={() => checkFix(finding, 'accepted')}>
            Close as fixed
          </Button>
          <Button icon={X} onClick={() => checkFix(finding, 'rejected')}>
            Not fixed yet
          </Button>
        </div>
      )}
    </section>
  );
}

function Detail({ title, text }: { title: string; text: string | null }) {
  if (!text) return null;
  return (
    <div>
      <p className={styles.label}>{title}</p>
      <Markdown>{text}</Markdown>
    </div>
  );
}

/** Where it is, when that can't be seen from where it stands. */
function PlaceOf({ remark: { place, outdated } }: { remark: Remark }) {
  if (outdated) return <Badge>{`Outdated. Was on ${lowerFirst(describePlace(place))}`}</Badge>;
  const isRange = place.kind === 'lines' && place.start !== place.end;
  return isRange ? <span className={styles.place}>{describePlace(place)}</span> : null;
}

function MayBePosted() {
  return (
    <p className={styles.label}>
      This was sent once and could not be found afterwards. Look for it before you post it again.
    </p>
  );
}

function OnForge({ url }: { url: string }) {
  return (
    <p>
      <ExternalLink href={url}>Open the comment</ExternalLink>
    </p>
  );
}

function ThreadCard({ thread }: { thread: Thread }) {
  const { activeId, setActive } = useReview();
  const { id, comments, resolved, outdated, place } = thread;
  const [first] = comments;
  const [isOpen, setOpen] = useState(!resolved);
  const isActive = id === activeId;
  if (!first) return null;

  return (
    <div className={styles.note} data-active={isActive || undefined}>
      {(resolved || outdated) && (
        <button
          type="button"
          className={styles.finding}
          aria-expanded={isOpen}
          onClick={() => {
            setOpen(!isOpen);
            if (isActive) setActive(undefined);
          }}
        >
          {isOpen ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
          <Badge>{resolved ? 'Resolved' : 'Outdated'}</Badge>
          <span className={styles.sentence}>
            {first.author}: {first.body}
          </span>
        </button>
      )}
      {(isOpen || isActive) && (
        <ol className={styles.messages} aria-label={`Discussion on ${describePlace(place)}`}>
          {comments.map(({ id: commentId, author, body, at, url, mine }) => (
            <li key={commentId} className={styles.message} data-mine={mine || undefined}>
              <p className={styles.author}>
                {mine ? 'You' : author}
                <time dateTime={at}>
                  <ExternalLink href={url}>{formatAgo(at)}</ExternalLink>
                </time>
              </p>
              <Markdown>{body}</Markdown>
            </li>
          ))}
        </ol>
      )}
      <ThreadState thread={thread} />
    </div>
  );
}
