import { changeDayNoteRoute, type DayNote, removeDayNoteRoute } from '@eng/contracts';
import { Button, ConfirmDialog, ListRow, StatusMark } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { Check, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useWorkspace } from '../shell/workspace';
import styles from './day.module.css';

export function NoteMark({ kind, resolved }: Pick<DayNote, 'kind'> & { resolved: boolean }) {
  if (resolved) return <StatusMark kind="success">Done</StatusMark>;
  if (kind === 'blocker') return <StatusMark kind="failure">Blocker</StatusMark>;
  if (kind === 'risk') return <StatusMark kind="note">Risk</StatusMark>;
  return <StatusMark kind="idle">Waiting on</StatusMark>;
}

interface NoteRowProps {
  note: DayNote;
  todayDate?: string | undefined;
  hideTicketLink?: boolean;
}

export function NoteRow({ note, todayDate, hideTicketLink = false }: NoteRowProps) {
  const workspace = useWorkspace();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const change = useHubMutation(changeDayNoteRoute);
  const remove = useHubMutation(removeDayNoteRoute, () => setConfirmDelete(false));

  const isResolved = note.resolvedAt !== null;
  const dueText = describeFollowUp(note.followUpDate, todayDate, isResolved);

  const detailParts: React.ReactNode[] = [];
  if (note.person) detailParts.push(`With ${note.person}`);
  if (dueText) detailParts.push(dueText);
  if (note.ticketKey && !hideTicketLink) {
    detailParts.push(
      <Link
        key="ticket"
        to="/w/$workspaceId/tickets/$ticketKey"
        params={{ workspaceId: workspace.id, ticketKey: note.ticketKey }}
        className={styles.mono}
      >
        {note.ticketKey}
      </Link>,
    );
  }

  return (
    <>
      <ListRow
        mark={<NoteMark kind={note.kind} resolved={isResolved} />}
        title={note.text}
        detail={
          detailParts.length > 0 ? (
            <span className={styles.inlineRow}>
              {detailParts.map((part, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static metadata sequence.
                <span key={index}>
                  {index > 0 ? ' · ' : ''}
                  {part}
                </span>
              ))}
            </span>
          ) : undefined
        }
        action={
          !workspace.archived && (
            <div className={layout.actions}>
              <Button
                icon={isResolved ? RotateCcw : Check}
                pending={change.isPending}
                aria-label={isResolved ? `Reopen ${note.text}` : `Mark done: ${note.text}`}
                onClick={() =>
                  change.mutate({
                    params: { workspaceId: workspace.id, noteId: note.id },
                    body: { resolved: !isResolved },
                  })
                }
              >
                {isResolved ? 'Reopen' : 'Done'}
              </Button>
              <Button
                variant="danger"
                icon={Trash2}
                aria-label={`Delete ${note.text}`}
                onClick={() => setConfirmDelete(true)}
              >
                Delete
              </Button>
            </div>
          )
        }
      />
      <ConfirmDialog
        title={`Delete this ${kindWord(note.kind)}?`}
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        confirm={{ label: 'Delete item', icon: Trash2, danger: true }}
        pending={remove.isPending}
        problem={remove.error?.message}
        onConfirm={() => remove.mutate({ params: { workspaceId: workspace.id, noteId: note.id } })}
      >
        <p>
          “{note.text}” will be permanently removed from {workspace.name}. This cannot be undone.
        </p>
      </ConfirmDialog>
    </>
  );
}

function kindWord(kind: DayNote['kind']): string {
  if (kind === 'blocker') return 'blocker';
  if (kind === 'risk') return 'risk';
  return 'waiting-on item';
}

function describeFollowUp(
  followUpDate: string | null,
  todayDate: string | undefined,
  resolved: boolean,
): string | null {
  if (!followUpDate) return null;
  if (resolved || !todayDate) return `Follow up ${followUpDate}`;
  if (followUpDate < todayDate) return `Overdue since ${followUpDate}`;
  if (followUpDate === todayDate) return 'Follow up today';
  return `Follow up ${followUpDate}`;
}
