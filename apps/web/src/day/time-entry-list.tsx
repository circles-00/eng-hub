import { removeTimeEntryRoute, type TimeEntry } from '@eng/contracts';
import { Button, ConfirmDialog, ExternalLink, List, ListRow, StatusMark } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { Lock, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useHubMutation } from '../hub/queries';
import { useWorkspace } from '../shell/workspace';
import styles from './day.module.css';
import { entryElapsedSeconds, formatSpent, formatTracked } from './format-duration';
import { ticketLink } from './ticket-link';
import { TimeEntryDialog } from './time-entry-dialog';

interface TimeEntryListProps {
  label: string;
  entries: readonly TimeEntry[];
  /** On the page of the ticket itself. */
  hideTicket?: boolean;
  /** The day they are listed under, which the rows then don't repeat. */
  day?: string | undefined;
  /** Edit and delete buttons only show when edit mode is open. */
  editMode?: boolean;
}

export function TimeEntryList({
  label,
  entries,
  hideTicket = false,
  day,
  editMode = false,
}: TimeEntryListProps) {
  const workspace = useWorkspace();
  const [editing, setEditing] = useState<TimeEntry>();
  const [deleting, setDeleting] = useState<TimeEntry>();
  const [now, setNow] = useState(Date.now);
  const remove = useHubMutation(removeTimeEntryRoute, () => setDeleting(undefined));

  const hasRunning = entries.some(isRunning);
  useEffect(() => {
    if (!hasRunning) return;
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [hasRunning]);

  return (
    <>
      <List label={label}>
        {entries.map((entry) => {
          const { ticketKey, ticketSummary, comment, spent, redmine } = entry;
          const isSynced = redmine !== null && redmine !== undefined;
          return (
            <ListRow
              key={entry.id}
              title={hideTicket ? formatSpent(spent) : (ticketSummary ?? ticketKey)}
              detail={
                <span className={styles.entryDetail}>
                  {!hideTicket && (
                    <Link
                      {...ticketLink(workspace.id, ticketKey, entry.connectionId)}
                      className={styles.mono}
                    >
                      {ticketKey}
                    </Link>
                  )}
                  {!hideTicket && formatSpent(spent, day) && <span>{formatSpent(spent, day)}</span>}
                  {isSynced && (
                    <ExternalLink href={redmine.issueUrl}>Redmine #{redmine.issueId}</ExternalLink>
                  )}
                  {comment && <span className={styles.entryNote}>{comment}</span>}
                </span>
              }
              meta={
                <span className={styles.inlineRow}>
                  {isRunning(entry) && <StatusMark kind="progress">Running</StatusMark>}
                  {isSynced && (
                    <span className={styles.syncedMark} title="Synced to Redmine (locked)">
                      <Lock size={13} aria-hidden />
                      <span>Synced</span>
                    </span>
                  )}
                  <strong className={styles.amount}>
                    {formatTracked(entryElapsedSeconds(entry, now))}
                  </strong>
                </span>
              }
              action={
                editMode &&
                !workspace.archived &&
                !isSynced && (
                  <div className={styles.rowActions}>
                    <Button
                      icon={Pencil}
                      aria-label={`Edit ${ticketKey} entry`}
                      onClick={() => setEditing(entry)}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="danger"
                      icon={Trash2}
                      aria-label={`Delete ${ticketKey} entry`}
                      onClick={() => {
                        remove.reset();
                        setDeleting(entry);
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                )
              }
            />
          );
        })}
      </List>
      {editing && (
        <TimeEntryDialog
          workspaceId={workspace.id}
          entry={editing}
          onClose={() => setEditing(undefined)}
        />
      )}
      <ConfirmDialog
        title={`Delete time entry for ${deleting?.ticketKey ?? ''}?`}
        open={deleting !== undefined}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
        confirm={{ label: 'Delete entry', icon: Trash2, danger: true }}
        pending={remove.isPending}
        problem={remove.error?.message}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate({ params: { workspaceId: workspace.id, entryId: deleting.id } });
        }}
      >
        <p>
          {deleting &&
            `This removes ${formatTracked(entryElapsedSeconds(deleting, now))} on ${deleting.ticketKey}, ${formatSpent(deleting.spent)}, from ${workspace.name}. This can’t be undone.`}
        </p>
      </ConfirmDialog>
    </>
  );
}

const isRunning = ({ spent }: TimeEntry) => spent.kind === 'clock' && spent.endedAt === null;
