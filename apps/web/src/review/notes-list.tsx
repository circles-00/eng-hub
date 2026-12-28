import type { FollowUpThread } from '@eng/contracts';
import { Badge, EmptyState, StatusMark, Tabs } from '@eng/ui';
import { useState } from 'react';
import { describePlace, nameOf } from './describe-place';
import { InlineCode } from './markdown';
import { DecisionMark, NoteCard, SeverityMark } from './notes';
import type { Note } from './rows';
import styles from './side-lists.module.css';

interface NotesListProps {
  /** In the order they stand in the change. */
  notes: readonly Note[];
  /** Findings that no longer show in the code. */
  dismissed: readonly Note[];
  followUps?: readonly FollowUpThread[];
  activeId: string | undefined;
  onOpen: (note: Note) => void;
  onOpenFollowUp?: (thread: FollowUpThread) => void;
}

/** Everything said about the change, with what the user dismissed on a tab of its own. */
export function NotesList({ dismissed, ...active }: NotesListProps) {
  const [tab, setTab] = useState<'active' | 'dismissed'>('active');
  return (
    <Tabs
      label="Which comments"
      value={tab}
      onChange={setTab}
      tabs={[
        {
          value: 'active',
          label: 'Active',
          count: active.notes.length + (active.followUps?.length ?? 0),
          content: <ActiveNotes {...active} />,
        },
        {
          value: 'dismissed',
          label: 'Dismissed',
          count: dismissed.length,
          content: <DismissedNotes notes={dismissed} />,
        },
      ]}
    />
  );
}

/** They have no place in the code to lead to, so they open here. */
function DismissedNotes({ notes }: Pick<NotesListProps, 'notes'>) {
  if (notes.length === 0) {
    return (
      <EmptyState title="Nothing dismissed">
        Findings that you dismiss leave the code and stay here.
      </EmptyState>
    );
  }
  return (
    <ul className={styles.list} aria-label="Dismissed comments">
      {notes.map((note) => (
        <li key={note.id}>
          <p className={styles.where}>{whereOf(note)}</p>
          <NoteCard note={note} />
        </li>
      ))}
    </ul>
  );
}

function whereOf({ place, outdated }: Pick<Note, 'place' | 'outdated'>): string {
  const file = place.kind === 'change' ? '' : `${nameOf(place.path)}, `;
  return `${file}${describePlace(place).toLowerCase()}${outdated ? ', outdated' : ''}`;
}

/** Each leads to its place. */
function ActiveNotes({
  notes,
  followUps = [],
  activeId,
  onOpen,
  onOpenFollowUp,
}: Omit<NotesListProps, 'dismissed'>) {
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
        const at = whereOf({ place: thread.place, outdated: false });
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
  const at = whereOf(note);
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
