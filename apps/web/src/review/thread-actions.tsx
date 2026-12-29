import type { Thread } from '@eng/contracts';
import { Button, IconButton, StatusMark } from '@eng/ui';
import { CheckCheck, Undo2 } from 'lucide-react';
import { FixComments, useCommentAgent } from '../agents/fix-comments';
import styles from './notes.module.css';
import { useReview } from './review-context';

interface MarkHandledProps {
  thread: Thread;
  iconOnly?: boolean;
}

/** For a comment that needs no code. A newer one in the thread opens it again. */
export function MarkHandled({ thread, iconOnly = false }: MarkHandledProps) {
  const { markHandled } = useReview().remarks;
  const newest = thread.comments.at(-1);
  if (!newest) return null;
  const props = {
    icon: CheckCheck,
    disabled: markHandled.isPending,
    onClick: () => markHandled.mutate({ threadId: thread.id, commentId: newest.id }),
  };
  return iconOnly ? (
    <IconButton label="Mark as handled" {...props} />
  ) : (
    <Button {...props}>Mark as handled</Button>
  );
}

/** Whether a comment on the user's own change still waits, and what to do about it. */
export function ThreadState({ thread }: { thread: Thread }) {
  const { open, canEdit, remarks } = useReview();
  const agent = useCommentAgent(open.change.id, [thread.id]);
  const isTaken = agent !== undefined && agent.state !== 'stopped';
  if (open.handled.includes(thread.id)) {
    return (
      <div className={styles.state}>
        <StatusMark kind="off">You marked it as handled</StatusMark>
        {canEdit && (
          <Button
            icon={Undo2}
            disabled={remarks.markHandled.isPending}
            onClick={() => remarks.markHandled.mutate({ threadId: thread.id, commentId: null })}
          >
            Undo
          </Button>
        )}
      </div>
    );
  }
  if (!open.unresolved.includes(thread.id)) return null;
  return (
    <div className={styles.state}>
      <StatusMark kind="attention">Unresolved</StatusMark>
      {(canEdit || isTaken) && <FixComments change={open.change} threadIds={[thread.id]} />}
      {canEdit && <MarkHandled thread={thread} />}
    </div>
  );
}
