import {
  addTimeEntryRoute,
  changeTimeEntryRoute,
  listTimeEntriesRoute,
  removeTimeEntryRoute,
  type TimeEntry,
  type TimeTotalsBucket,
  ticketKeySchema,
  type WorklogSendOutcome,
} from '@eng/contracts';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  List,
  ListRow,
  Notice,
  PageHeader,
  Panel,
  Tabs,
  TextField,
} from '@eng/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useWorkspacePage } from '../shell/workspace';
import styles from './day.module.css';
import {
  browserTimeZone,
  entryElapsedSeconds,
  formatDay,
  formatTimeRange,
  formatTracked,
  fromDateTimeLocal,
  toDateTimeLocal,
} from './format-duration';
import { todayLocalIso } from './parse-quick-add';
import { SendWorklogsDialog, WorklogOutcomeNotice } from './send-worklogs';
import { SyncMark } from './sync-mark';
import { ticketLink } from './ticket-link';

type EntryModal = { mode: 'add' } | { mode: 'edit'; entry: TimeEntry };

export function TimePage() {
  const workspace = useWorkspacePage('Time');
  const timeZone = browserTimeZone();
  const [date, setDate] = useState(() => todayLocalIso());
  const [period, setPeriod] = useState<'day' | 'week'>('day');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [entryModal, setEntryModal] = useState<EntryModal>();
  const [deleting, setDeleting] = useState<TimeEntry>();
  const [sending, setSending] = useState<TimeEntry[]>();
  const [sendResults, setSendResults] = useState<WorklogSendOutcome[] | null>(null);
  const [now, setNow] = useState(Date.now);

  const query = useQuery({
    ...hubQuery(listTimeEntriesRoute, {
      params: { workspaceId: workspace.id },
      query: { tz: timeZone, date },
    }),
    placeholderData: keepPreviousData,
  });

  useEffect(() => {
    if (!query.data?.running) return;
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [query.data?.running]);

  const remove = useHubMutation(removeTimeEntryRoute, () => setDeleting(undefined));

  const entries = (period === 'day' ? query.data?.dayEntries : query.data?.weekEntries) ?? [];
  const jiraConnections = query.data?.jiraConnections ?? [];
  const sendableEntries = entries.filter(
    (entry) => entry.endedAt !== null && entry.syncStatus !== 'synced',
  );
  const validSelected = selectedIds.filter((id) =>
    sendableEntries.some((entry) => entry.id === id),
  );

  function toggleSelected(id: string, checked: boolean) {
    setSelectedIds((prev) =>
      checked ? [...new Set([...prev, id])] : prev.filter((item) => item !== id),
    );
  }

  function showDate(next: string) {
    setDate(next);
    setSendResults(null);
  }

  function shiftDate(deltaDays: number) {
    const [y, m, d] = date.split('-').map(Number);
    const next = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + deltaDays));
    showDate(
      `${String(next.getUTCFullYear()).padStart(4, '0')}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`,
    );
  }

  const chosenEntries = entries.filter((entry) => validSelected.includes(entry.id));

  return (
    <>
      <PageHeader title="Time">
        {!workspace.archived && (
          <div className={layout.actions}>
            <Button icon={Plus} onClick={() => setEntryModal({ mode: 'add' })}>
              Add entry
            </Button>
            {jiraConnections.length > 0 && (
              <Button
                variant="main"
                icon={Send}
                disabled={chosenEntries.length === 0}
                onClick={() => {
                  setSendResults(null);
                  setSending(chosenEntries);
                }}
              >
                {chosenEntries.length > 0 ? `Send ${chosenEntries.length} to Jira` : 'Send to Jira'}
              </Button>
            )}
          </div>
        )}
      </PageHeader>

      <Loaded query={query} label="Loading time entries">
        {(summary) => (
          <div className={styles.column}>
            <Panel>
              <div className={styles.dateNav}>
                <span className={styles.muted}>
                  Showing {summary.timeZone} · {summary.date} (week {summary.weekStart} to{' '}
                  {summary.weekEnd})
                </span>
                <div className={styles.inlineRow}>
                  <Button icon={ChevronLeft} onClick={() => shiftDate(-1)}>
                    Previous day
                  </Button>
                  <input
                    type="date"
                    aria-label="Reference date"
                    className={styles.dateInput}
                    value={date}
                    onChange={(event) => {
                      if (event.target.value) showDate(event.target.value);
                    }}
                  />
                  <Button icon={ChevronRight} onClick={() => shiftDate(1)}>
                    Next day
                  </Button>
                  <Button variant="quiet" onClick={() => showDate(todayLocalIso())}>
                    Today
                  </Button>
                </div>
              </div>
            </Panel>

            <Tabs
              label="Totals period"
              tabs={[
                {
                  value: 'day' as const,
                  label: 'Day',
                  content: (
                    <div className={styles.totalsGrid}>
                      <TotalsPanel
                        title="Day totals by ticket"
                        bucket={summary.dayTotals}
                        mode="ticket"
                        workspaceId={workspace.id}
                      />
                      <TotalsPanel
                        title="Day totals by project"
                        bucket={summary.dayTotals}
                        mode="project"
                        workspaceId={workspace.id}
                      />
                    </div>
                  ),
                },
                {
                  value: 'week' as const,
                  label: 'Week',
                  content: (
                    <div className={styles.totalsGrid}>
                      <TotalsPanel
                        title="Week totals by ticket"
                        bucket={summary.weekTotals}
                        mode="ticket"
                        workspaceId={workspace.id}
                      />
                      <TotalsPanel
                        title="Week totals by project"
                        bucket={summary.weekTotals}
                        mode="project"
                        workspaceId={workspace.id}
                      />
                    </div>
                  ),
                },
              ]}
              value={period}
              onChange={setPeriod}
            />

            {sendResults && (
              <WorklogOutcomeNotice
                results={sendResults}
                onRetry={(ids) => {
                  setSelectedIds(ids);
                  setSending(summary.weekEntries.filter(({ id }) => ids.includes(id)));
                }}
                onDismiss={() => setSendResults(null)}
              />
            )}

            <Panel
              title={`Time entries, ${
                period === 'day'
                  ? formatDay(summary.date)
                  : `${formatDay(summary.weekStart)} to ${formatDay(summary.weekEnd)}`
              }`}
              flush
              action={
                !workspace.archived &&
                sendableEntries.length > 0 && (
                  <Button
                    variant="quiet"
                    onClick={() =>
                      setSelectedIds(
                        validSelected.length === sendableEntries.length
                          ? []
                          : sendableEntries.map((entry) => entry.id),
                      )
                    }
                  >
                    {validSelected.length === sendableEntries.length
                      ? 'Clear selection'
                      : `Select unsent (${sendableEntries.length})`}
                  </Button>
                )
              }
            >
              {entries.length === 0 ? (
                <EmptyState
                  title={
                    period === 'day'
                      ? 'No time tracked on this day'
                      : 'No time tracked in this week'
                  }
                  action={
                    !workspace.archived && (
                      <Button
                        variant="main"
                        icon={Plus}
                        onClick={() => setEntryModal({ mode: 'add' })}
                      >
                        Add time entry
                      </Button>
                    )
                  }
                >
                  Start a timer from any ticket, or add an entry by hand.
                </EmptyState>
              ) : (
                <List label="Time entries">
                  {entries.map((entry) => {
                    const canSelect =
                      !workspace.archived &&
                      entry.endedAt !== null &&
                      entry.syncStatus !== 'synced';
                    const elapsed = entryElapsedSeconds(entry, now);
                    return (
                      <ListRow
                        key={entry.id}
                        mark={
                          canSelect ? (
                            <Checkbox
                              label={`Select ${entry.ticketKey} entry`}
                              hideLabel
                              checked={validSelected.includes(entry.id)}
                              onChange={(event) => toggleSelected(entry.id, event.target.checked)}
                            />
                          ) : undefined
                        }
                        title={entry.comment || entry.ticketSummary || entry.ticketKey}
                        detail={
                          <span className={styles.inlineRow}>
                            <Link
                              {...ticketLink(
                                workspace.id,
                                entry.ticketKey,
                                entry.site?.connectionId,
                              )}
                              className={styles.mono}
                            >
                              {entry.ticketKey}
                            </Link>
                            <span>· {formatTimeRange(entry.startedAt, entry.endedAt)}</span>
                            <SyncMark entry={entry} />
                          </span>
                        }
                        meta={<span className={styles.tabular}>{formatTracked(elapsed)}</span>}
                        action={
                          !workspace.archived && (
                            <div className={styles.rowActions}>
                              <Button
                                icon={Pencil}
                                aria-label={`Edit ${entry.ticketKey} entry`}
                                onClick={() => setEntryModal({ mode: 'edit', entry })}
                              >
                                Edit
                              </Button>
                              <Button
                                variant="danger"
                                icon={Trash2}
                                aria-label={`Delete ${entry.ticketKey} entry`}
                                onClick={() => setDeleting(entry)}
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
              )}
            </Panel>
          </div>
        )}
      </Loaded>

      {entryModal && (
        <TimeEntryDialog
          workspaceId={workspace.id}
          modal={entryModal}
          onClose={() => setEntryModal(undefined)}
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
          This removes the tracked time entry from {workspace.name}. If it was already sent to Jira,
          the existing Jira worklog is not deleted. This cannot be undone.
        </p>
      </ConfirmDialog>

      {sending && (
        <SendWorklogsDialog
          workspaceId={workspace.id}
          entries={sending}
          connections={jiraConnections}
          onClose={() => setSending(undefined)}
          onDone={(results) => {
            setSending(undefined);
            setSendResults(results);
            setSelectedIds([]);
          }}
          onProblem={query.refetch}
        />
      )}
    </>
  );
}

function TotalsPanel({
  title,
  bucket,
  mode,
  workspaceId,
}: {
  title: string;
  bucket: TimeTotalsBucket;
  mode: 'ticket' | 'project';
  workspaceId: string;
}) {
  const rows = mode === 'ticket' ? bucket.byTicket : bucket.byProject;
  return (
    <Panel title={title} flush>
      {rows.length === 0 ? (
        <EmptyState title="No time in this period" />
      ) : (
        <>
          <table className={styles.totalsTable}>
            <thead>
              <tr>
                <th>{mode === 'ticket' ? 'Ticket' : 'Project'}</th>
                <th>Tracked</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const summaryPart = row.label.startsWith(`${row.key} — `)
                  ? row.label.slice(row.key.length + 3)
                  : null;
                return (
                  <tr key={row.key}>
                    <td>
                      {mode === 'ticket' ? (
                        <Link {...ticketLink(workspaceId, row.key)} className={styles.plainLink}>
                          <code className={styles.mono}>{row.key}</code>
                          {summaryPart ? ` — ${summaryPart}` : ''}
                        </Link>
                      ) : (
                        row.label
                      )}
                    </td>
                    <td>{formatTracked(row.seconds)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className={styles.totalFooter}>
            <span>Total</span>
            <span>{formatTracked(bucket.totalSeconds)}</span>
          </div>
        </>
      )}
    </Panel>
  );
}

function TimeEntryDialog({
  workspaceId,
  modal,
  onClose,
}: {
  workspaceId: string;
  modal: EntryModal;
  onClose: () => void;
}) {
  const isEdit = modal.mode === 'edit';
  const defaultEnd = new Date();
  const defaultStart = new Date(defaultEnd.getTime() - 30 * 60_000);

  // Once Jira may have it, it stays on that ticket.
  const isSent = isEdit && ['synced', 'modified', 'unconfirmed'].includes(modal.entry.syncStatus);
  const [ticketKey, setTicketKey] = useState(isEdit ? modal.entry.ticketKey : '');
  const [startLocal, setStartLocal] = useState(
    isEdit ? toDateTimeLocal(modal.entry.startedAt) : toDateTimeLocal(defaultStart.toISOString()),
  );
  const [endLocal, setEndLocal] = useState(
    isEdit
      ? modal.entry.endedAt
        ? toDateTimeLocal(modal.entry.endedAt)
        : ''
      : toDateTimeLocal(defaultEnd.toISOString()),
  );
  const [comment, setComment] = useState(isEdit ? modal.entry.comment : '');
  const [error, setError] = useState<string>();

  const add = useHubMutation(addTimeEntryRoute, onClose);
  const change = useHubMutation(changeTimeEntryRoute, onClose);
  const formId = 'time-entry-form';

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    const keyCheck = ticketKeySchema.safeParse(ticketKey);
    if (!keyCheck.success) {
      setError(keyCheck.error.issues[0]?.message ?? 'Enter a valid ticket key.');
      return;
    }
    // The fields show no seconds, so a time that wasn't touched is kept as it is.
    const read = (local: string, saved: string | null) =>
      saved && local === toDateTimeLocal(saved) ? saved : fromDateTimeLocal(local);
    const startedAt = read(startLocal, isEdit ? modal.entry.startedAt : null);
    const endedAt = read(endLocal, isEdit ? modal.entry.endedAt : null);
    if (!startedAt) {
      setError('Enter a valid start time.');
      return;
    }
    if (!isEdit && !endedAt) {
      setError('Enter a valid end time.');
      return;
    }
    if (endedAt && Date.parse(endedAt) <= Date.parse(startedAt)) {
      setError('End time must be after start time.');
      return;
    }
    setError(undefined);

    if (isEdit) {
      change.mutate({
        params: { workspaceId, entryId: modal.entry.id },
        body: {
          ...(isSent ? {} : { ticketKey: keyCheck.data }),
          startedAt,
          ...(endedAt ? { endedAt } : {}),
          comment,
        },
      });
    } else if (endedAt) {
      add.mutate({
        params: { workspaceId },
        body: { ticketKey: keyCheck.data, startedAt, endedAt, comment },
      });
    }
  }

  const pending = add.isPending || change.isPending;
  const serverError = add.error?.message ?? change.error?.message;

  return (
    <Dialog
      title={isEdit ? `Edit ${modal.entry.ticketKey} entry` : 'Add time entry'}
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="main" type="submit" form={formId} pending={pending}>
            {isEdit ? 'Save changes' : 'Add entry'}
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
        <TextField
          label="Ticket key"
          name="ticketKey"
          value={ticketKey}
          placeholder="WEB-123"
          disabled={isSent}
          hint={
            isSent
              ? 'It was sent to Jira on this ticket. Send it again to update the worklog there.'
              : undefined
          }
          onChange={(event) => setTicketKey(event.target.value)}
        />
        <TextField
          label="Start"
          name="start"
          type="datetime-local"
          value={startLocal}
          onChange={(event) => setStartLocal(event.target.value)}
        />
        <TextField
          label="End"
          name="end"
          type="datetime-local"
          value={endLocal}
          onChange={(event) => setEndLocal(event.target.value)}
        />
        <TextField
          label="Note (optional)"
          name="comment"
          value={comment}
          placeholder="What you worked on"
          onChange={(event) => setComment(event.target.value)}
        />
        {(error || serverError) && <Notice kind="error" title={error ?? serverError ?? ''} />}
      </form>
    </Dialog>
  );
}
