import type { FollowUpThread } from '@eng/contracts';
import { Badge, EmptyState, StatusMark } from '@eng/ui';
import { describePlace, nameOf } from './describe-place';
import { InlineCode } from './markdown';
import { DecisionMark, SeverityMark } from './notes';
import type { Note } from './rows';
import styles from './side-lists.module.css';

interface NotesListProps {
  /** In the order they stand in the change. */
  notes: readonly Note[];
  followUps?: readonly FollowUpThread[];
  activeId: string | undefined;
  onOpen: (note: Note) => void;
  onOpenFollowUp?: (thread: FollowUpThread) => void;
}

/** Everything said about the change. Each leads to its place. */
export function NotesList({
  notes,
  followUps = [],
  activeId,
  onOpen,
  onOpenFollowUp,
}: NotesListProps) {
  if (notes.length === 0 && followUps.length === 0) {
    return (
      <EmptyState title="No comments yet">Press a line number to write the first one.</EmptyState>
    );
  }
  return (
    <ul className={styles.list} aria-label="Comments">
      {notes.map((note) => (
        <li key={note.id}>
          <button
            type="button"
            className={styles.item}
            aria-current={note.id === activeId || undefined}
            onClick={() => onOpen(note)}
          >
            <Entry note={note} />
          </button>
        </li>
      ))}
      {followUps.map((thread) => {
        const where = thread.place.kind === 'change' ? '' : `${nameOf(thread.place.path)}, `;
        const at = `${where}${describePlace(thread.place).toLowerCase()}`;
        const firstQuestion = thread.messages.find((m) => m.role === 'user')?.text ?? 'Follow-up';
        return (
          <li key={`followup:${thread.id}`}>
            <button type="button" className={styles.item} onClick={() => onOpenFollowUp?.(thread)}>
              <Text text={firstQuestion} at={at} />
              <span className={styles.facts}>
                <Badge>Follow-up</Badge>
                {thread.state === 'answering' && <StatusMark kind="progress">Answering</StatusMark>}
                {thread.messages.length > 0 && (
                  <span>
                    {thread.messages.length === 1
                      ? '1 message'
                      : `${thread.messages.length} messages`}
                  </span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Entry({ note }: { note: Note }) {
  const { place, outdated } = note;
  const where = place.kind === 'change' ? '' : `${nameOf(place.path)}, `;
  const at = `${where}${describePlace(place).toLowerCase()}${outdated ? ', outdated' : ''}`;
  if (note.kind === 'typed') return <Text text="Being written" at={at} />;
  if (note.kind === 'thread') {
    const [first] = note.thread.comments;
    return (
      <>
        <Text text={first?.body ?? ''} at={at} />
        <span className={styles.facts}>
          {first?.mine ? 'You' : first?.author}
          {note.thread.comments.length > 1 && <span>{note.thread.comments.length} messages</span>}
          {note.thread.resolved && <Badge>Resolved</Badge>}
        </span>
      </>
    );
  }
  const { remark } = note;
  return (
    <>
      <Text text={remark.text} at={at} />
      <span className={styles.facts}>
        {remark.severity && <SeverityMark severity={remark.severity} />}
        {remark.author === 'ai' ? <Badge>AI</Badge> : 'You'}
        {remark.author === 'ai' ? (
          <DecisionMark finding={remark} />
        ) : (
          <Badge>{remark.posted ? 'Posted' : 'Not posted yet'}</Badge>
        )}
      </span>
    </>
  );
}

function Text({ text, at }: { text: string; at: string }) {
  return (
    <>
      <span className={styles.text}>
        <InlineCode>{text}</InlineCode>
      </span>
      <span className={styles.place}>{at}</span>
    </>
  );
}
