import { type FollowUpThread, type Place, type Remark, reviewToolNames } from '@eng/contracts';
import { Badge, Button, ConfirmDialog, Dialog, Notice, StatusMark, TextArea } from '@eng/ui';
import { ArrowLeft, RotateCcw, Send, Square } from 'lucide-react';
import { type KeyboardEvent, useState } from 'react';
import { formatAgo } from '../shared/format-time';
import { describePlace } from './describe-place';
import styles from './follow-up-panel.module.css';
import { InlineCode, Markdown } from './markdown';
import { type FollowUpTarget, useReview } from './review-context';
import { useTyping } from './typing-context';

interface FollowUpPanelProps {
  target: FollowUpTarget;
  onBack?: (() => void) | undefined;
}

/** It goes on when there is a newer review. */
export function followUpOn(remark: Remark, threads: readonly FollowUpThread[]) {
  return threads.findLast(({ remarkId }) => remarkId === remark.id);
}

/** Resolves the existing thread (if any) and metadata for a follow-up target. */
export function resolveFollowUp(
  target: FollowUpTarget,
  threads: readonly FollowUpThread[],
  remarks: readonly Remark[],
  reviewId: string | undefined,
): { thread: FollowUpThread | undefined; place: Place; remark: Remark | undefined } {
  if (target.kind === 'thread') {
    const thread = threads.find((item) => item.id === target.threadId);
    const remark = thread?.remarkId
      ? remarks.find((item) => item.id === thread.remarkId)
      : undefined;
    return { thread, place: thread?.place ?? { kind: 'change' }, remark };
  }
  if (target.kind === 'finding') {
    const thread = followUpOn(target.remark, threads);
    return { thread, place: target.remark.place, remark: target.remark };
  }
  const thread = threads.find(
    (item) =>
      item.remarkId === null &&
      samePlace(item.place, target.place) &&
      (!reviewId || item.reviewId === reviewId),
  );
  return { thread, place: target.place, remark: undefined };
}

export function FollowUpPanel({ target, onBack }: FollowUpPanelProps) {
  const { open, canEdit, ai } = useReview();
  const { typed } = useTyping();
  const review = open.aiReview;
  const resolved = resolveFollowUp(target, open.followUps, open.remarks, review?.id);
  const { thread, place, remark } = resolved;
  const draftKey = `follow-up:${remark?.id ?? JSON.stringify(place)}`;
  const draft = typed.typed[draftKey] ?? '';
  const isAnswering = thread?.state === 'answering';
  const lastUserMessage = thread?.messages.findLast((msg) => msg.role === 'user');
  const [isStopping, setStopping] = useState(false);
  const canAsk = Boolean(canEdit && review?.canFollowUp && !isAnswering);

  function send(questionText: string) {
    const trimmed = questionText.trim();
    if (!review || trimmed === '' || isAnswering || ai.askFollowUp.isPending) return;
    ai.askFollowUp.mutate(
      {
        reviewId: review.id,
        threadId: thread?.id,
        remarkId: thread ? undefined : (remark?.id ?? null),
        place: thread || remark ? undefined : place,
        question: trimmed,
      },
      {
        onSuccess: () => typed.clear(draftKey),
      },
    );
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      send(draft);
    }
  }

  const placeLabel =
    place.kind === 'change'
      ? 'Whole change'
      : `${place.path}, ${describePlace(place).toLowerCase()}`;

  return (
    <div className={styles.panel}>
      <div className={styles.target}>
        {onBack && (
          <div>
            <Button variant="quiet" icon={ArrowLeft} onClick={onBack}>
              Back to comments
            </Button>
          </div>
        )}
        <p className={styles.where}>{placeLabel}</p>
        {remark && (
          <p className={styles.subject}>
            <InlineCode>{remark.text}</InlineCode>
          </p>
        )}
      </div>

      <ol className={styles.messages} aria-label="Follow-up conversation">
        {(!thread || thread.messages.length === 0) && !isAnswering && (
          <li className={styles.empty}>
            Ask about {remark ? 'this finding' : 'these lines'}.{' '}
            {review ? reviewToolNames[review.tool] : 'The AI'} knows its review and can read the
            code, but not change it.
          </li>
        )}
        {thread?.messages.map((message) => (
          <li
            key={message.id}
            className={styles.message}
            data-mine={message.role === 'user' || undefined}
          >
            <p className={styles.author}>
              {message.role === 'user' ? 'You' : <Badge>AI</Badge>}
              <time className={styles.time} dateTime={message.at}>
                {formatAgo(message.at)}
              </time>
            </p>
            <Markdown>{message.text}</Markdown>
          </li>
        ))}
        {isAnswering && (
          <li className={styles.message}>
            <p className={styles.author}>
              <Badge>AI</Badge>
              <StatusMark kind="progress">Answering</StatusMark>
            </p>
            {thread.streaming ? (
              <Markdown>{thread.streaming}</Markdown>
            ) : (
              <p className={styles.empty}>Reading the code...</p>
            )}
          </li>
        )}
      </ol>

      <div className={styles.composer}>
        {thread?.state === 'failed' && (
          <Notice
            kind="error"
            title={thread.problem ?? 'Could not get an answer.'}
            action={
              lastUserMessage && review?.canFollowUp ? (
                <Button icon={RotateCcw} onClick={() => send(lastUserMessage.text)}>
                  Retry
                </Button>
              ) : undefined
            }
          />
        )}
        {ai.askFollowUp.error && <Notice kind="error" title={ai.askFollowUp.error.message} />}

        <TextArea
          label="Follow-up question"
          value={draft}
          maxLength={20_000}
          disabled={!canAsk}
          placeholder={
            review?.canFollowUp ? 'Ask about this code or finding...' : 'Run an AI review first.'
          }
          onChange={(event) => typed.set(draftKey, event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className={styles.composerActions}>
          {isAnswering && thread ? (
            <Button
              variant="danger"
              icon={Square}
              onClick={() => {
                ai.cancelFollowUp.reset();
                setStopping(true);
              }}
            >
              Stop answer
            </Button>
          ) : (
            <Button
              variant="main"
              icon={Send}
              disabled={!canAsk || draft.trim() === ''}
              pending={ai.askFollowUp.isPending}
              onClick={() => send(draft)}
            >
              Ask
            </Button>
          )}
        </div>
      </div>
      {thread && (
        <ConfirmDialog
          title="Stop this answer?"
          open={isStopping}
          onOpenChange={setStopping}
          confirm={{ label: 'Stop answer', icon: Square, danger: true }}
          pending={ai.cancelFollowUp.isPending}
          problem={ai.cancelFollowUp.error?.message}
          changed={
            ai.cancelFollowUp.isIdle && !isAnswering ? 'This answer has ended meanwhile' : undefined
          }
          onConfirm={() =>
            ai.cancelFollowUp.mutate(thread.id, { onSuccess: () => setStopping(false) })
          }
        >
          <p>
            {review ? reviewToolNames[review.tool] : 'The AI'} stops answering
            {review && (
              <>
                {' '}
                on <code>{review.machineName}</code>
              </>
            )}
            . Your question stays, and the part of the answer that is there is not kept.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

interface FollowUpDialogProps {
  target: FollowUpTarget | undefined;
  onClose: () => void;
}

/** Mobile sheet/dialog for follow-up threads on narrow screens. */
export function FollowUpDialog({ target, onClose }: FollowUpDialogProps) {
  if (!target) return null;
  return (
    <Dialog
      title="Follow-up"
      open
      onOpenChange={(open) => !open && onClose()}
      actions={<Button onClick={onClose}>Done</Button>}
    >
      <div className={styles.dialogBody}>
        <FollowUpPanel target={target} />
      </div>
    </Dialog>
  );
}

function samePlace(a: Place, b: Place): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'change') return true;
  if (a.kind === 'file' && b.kind === 'file') return a.path === b.path;
  return (
    a.kind === 'lines' &&
    b.kind === 'lines' &&
    a.path === b.path &&
    a.side === b.side &&
    a.start === b.start &&
    a.end === b.end
  );
}
