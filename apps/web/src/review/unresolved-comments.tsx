import type { Thread } from '@eng/contracts';
import { Button, Checkbox, Disclosure, ExternalIconLink } from '@eng/ui';
import { Undo2 } from 'lucide-react';
import { useState } from 'react';
import { FixComments, useCommentAgent } from '../agents/fix-comments';
import { forgeNames } from '../reviews/change-list';
import { formatAgo } from '../shared/format-time';
import { whereOf } from './describe-place';
import { InlineCode } from './markdown';
import { useReview } from './review-context';
import { MarkHandled } from './thread-actions';
import styles from './unresolved-comments.module.css';

/** More of them would push the code far down. */
const mostAtOnce = 5;

/** The last word of somebody else in it. */
const waitingIn = ({ comments }: Thread) =>
  comments.findLast(
    ({ mine, body }) => !mine && body.replace(/<!--[\s\S]*?-->/g, '').trim() !== '',
  ) ?? comments.at(-1);

/** What others wrote on the user's own change that nothing answered since. */
export function UnresolvedComments() {
  const { open, canEdit, chosenThreads, setChosenThreads } = useReview();
  const [showsAll, setShowsAll] = useState(false);
  const find = (ids: readonly string[]) =>
    ids.flatMap((id) => open.threads.find((thread) => thread.id === id) ?? []);
  const unresolved = find(open.unresolved);
  const handled = find(open.handled);
  const all = unresolved.map(({ id }) => id);
  const chosen = all.filter((id) => chosenThreads.has(id));
  const agent = useCommentAgent(open.change.id, all);
  const isTaken = agent !== undefined && agent.state !== 'stopped';
  const shown = showsAll ? unresolved : unresolved.slice(0, mostAtOnce);

  if (unresolved.length === 0 && handled.length === 0) return null;

  function toggle(id: string) {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosenThreads(next);
  }

  return (
    <section className={styles.section} aria-label="Unresolved comments">
      {unresolved.length > 0 && (
        <div className={styles.header}>
          <span className={styles.heading}>
            {unresolved.length === 1
              ? '1 unresolved comment'
              : `${unresolved.length} unresolved comments`}
          </span>
          {canEdit && all.length > 1 && (chosen.length > 0 || !isTaken) && (
            <FixComments
              again
              change={open.change}
              threadIds={chosen.length > 0 ? chosen : all}
              label={
                chosen.length > 0
                  ? `Fix ${chosen.length} chosen with AI`
                  : `Fix all ${all.length} with AI`
              }
            />
          )}
        </div>
      )}
      {shown.length > 0 && (
        <ul className={styles.list}>
          {shown.map((thread) => (
            <Row
              key={thread.id}
              thread={thread}
              isChosen={chosen.includes(thread.id)}
              onToggle={canEdit && all.length > 1 ? () => toggle(thread.id) : undefined}
            />
          ))}
        </ul>
      )}
      {unresolved.length > mostAtOnce && (
        <div>
          <Button variant="quiet" onClick={() => setShowsAll(!showsAll)}>
            {showsAll ? 'Show fewer' : `Show all ${unresolved.length}`}
          </Button>
        </div>
      )}
      {handled.length > 0 && (
        <Disclosure title={`Marked as handled (${handled.length})`}>
          <ul className={styles.list}>
            {handled.map((thread) => (
              <HandledRow key={thread.id} thread={thread} />
            ))}
          </ul>
        </Disclosure>
      )}
    </section>
  );
}

interface RowProps {
  thread: Thread;
  isChosen: boolean;
  /** Nothing to choose from when it is the only one. */
  onToggle: (() => void) | undefined;
}

function Row({ thread, isChosen, onToggle }: RowProps) {
  const { open, canEdit } = useReview();
  const comment = waitingIn(thread);
  const agent = useCommentAgent(open.change.id, [thread.id]);
  if (!comment) return null;
  const isTaken = agent !== undefined && agent.state !== 'stopped';
  return (
    <li className={styles.row}>
      {onToggle && (
        <div className={styles.choose}>
          <Checkbox
            label={`Choose the comment by ${comment.author}: ${comment.body.slice(0, 80)}`}
            hideLabel
            checked={isChosen}
            onChange={onToggle}
          />
        </div>
      )}
      <Opener thread={thread} comment={comment} />
      <div className={styles.actions}>
        {(canEdit || isTaken) && <FixComments change={open.change} threadIds={[thread.id]} />}
        {canEdit && <MarkHandled thread={thread} iconOnly />}
        <ExternalIconLink label={`Open on ${forgeNames[open.change.service]}`} href={comment.url} />
      </div>
    </li>
  );
}

function HandledRow({ thread }: { thread: Thread }) {
  const { canEdit, remarks } = useReview();
  const comment = waitingIn(thread);
  if (!comment) return null;
  return (
    <li className={styles.row}>
      <Opener thread={thread} comment={comment} />
      {canEdit && (
        <div className={styles.actions}>
          <Button
            icon={Undo2}
            disabled={remarks.markHandled.isPending}
            onClick={() => remarks.markHandled.mutate({ threadId: thread.id, commentId: null })}
          >
            Undo
          </Button>
        </div>
      )}
    </li>
  );
}

interface OpenerProps {
  thread: Thread;
  comment: Thread['comments'][number];
}

function Opener({ thread, comment }: OpenerProps) {
  const { openNote } = useReview();
  return (
    <button type="button" className={styles.opener} onClick={() => openNote(thread)}>
      <span className={styles.about}>
        <strong>{comment.author}</strong>
        <time dateTime={comment.at}>{formatAgo(comment.at)}</time>
        <span>{whereOf(thread)}</span>
      </span>
      <span className={styles.words}>
        <InlineCode>{comment.body}</InlineCode>
      </span>
    </button>
  );
}
