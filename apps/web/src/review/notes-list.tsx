import { Badge, EmptyState } from '@eng/ui';
import { describePlace, nameOf } from './describe-place';
import { DecisionMark, SeverityMark } from './notes';
import type { Note } from './rows';
import styles from './side-lists.module.css';

interface NotesListProps {
  /** In the order they stand in the change. */
  notes: readonly Note[];
  activeId: string | undefined;
  onOpen: (note: Note) => void;
}

/** Everything said about the change. Each leads to its place. */
export function NotesList({ notes, activeId, onOpen }: NotesListProps) {
  if (notes.length === 0) {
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
      <span className={styles.text}>{text}</span>
      <span className={styles.place}>{at}</span>
    </>
  );
}
