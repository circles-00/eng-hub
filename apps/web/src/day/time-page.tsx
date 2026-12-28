import {
  addTimeEntryRoute,
  changeTimeEntryRoute,
  listTimeEntriesRoute,
  removeTimeEntryRoute,
  sendWorklogsRoute,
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
  Select,
  StatusMark,
  Tabs,
  TextField,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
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
  formatTimeRange,
  formatTracked,
  fromDateTimeLocal,
  toDateTimeLocal,
} from './format-duration';
import { todayLocalIso } from './parse-quick-add';

type EntryModal = { mode: 'add' } | { mode: 'edit'; entry: TimeEntry };

export function TimePage() {
  const workspace = useWorkspacePage('Time');
  const timeZone = browserTimeZone();
  const [date, setDate] = useState(() => todayLocalIso());
  const [period, setPeriod] = useState<'day' | 'week'>('day');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [entryModal, setEntryModal] = useState<EntryModal>();
  const [deleting, setDeleting] = useState<TimeEntry>();
  const [confirmSend, setConfirmSend] = useState(false);
  const [sendResults, setSendResults] = useState<WorklogSendOutcome[] | null>(null);
  const [now, setNow] = useState(Date.now);

  const query = useQuery(
    hubQuery(listTimeEntriesRoute, {
      params: { workspaceId: workspace.id },
      query: { tz: timeZone, date },
    }),
  );

  useEffect(() => {
    if (!query.data?.running) return;
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [query.data?.running]);

  const remove = useHubMutation(removeTimeEntryRoute, () => setDeleting(undefined));

  const entries = query.data?.entries ?? [];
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

  function shiftDate(deltaDays: number) {
    const [y, m, d] = date.split('-').map(Number);
    const next = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + deltaDays));
    setDate(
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
                  setConfirmSend(true);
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
                      if (event.target.value) setDate(event.target.value);
                    }}
                  />
                  <Button icon={ChevronRight} onClick={() => shiftDate(1)}>
                    Next day
                  </Button>
                  <Button variant="quiet" onClick={() => setDate(todayLocalIso())}>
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
                onRetryFailed={(failedIds) => {
                  setSelectedIds(failedIds);
                  setConfirmSend(true);
                }}
                onDismiss={() => setSendResults(null)}
              />
            )}

            <Panel
              title="Time entries"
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
              {summary.entries.length === 0 ? (
                <EmptyState
                  title="No time tracked yet"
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
                  {summary.entries.map((entry) => {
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
                              to="/w/$workspaceId/tickets/$ticketKey"
                              params={{ workspaceId: workspace.id, ticketKey: entry.ticketKey }}
                              className={styles.mono}
                            >
                              {entry.ticketKey}
                            </Link>
                            <span>· {formatTimeRange(entry.startedAt, entry.endedAt)}</span>
                            <EntrySyncStatus entry={entry} />
                          </span>
                        }
                        meta={<span className={styles.tabular}>{formatTracked(elapsed)}</span>}
                        action={
                          !workspace.archived && (
                            <div className={layout.actions}>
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

      {confirmSend && chosenEntries.length > 0 && jiraConnections.length > 0 && (
        <SendWorklogsDialog
          workspaceId={workspace.id}
          entries={chosenEntries}
          connections={jiraConnections}
          onClose={() => setConfirmSend(false)}
          onDone={(results) => {
            setConfirmSend(false);
            setSendResults(results);
            const failedIds = results
              .filter((item) => item.outcome === 'failed')
              .map((item) => item.entryId);
            setSelectedIds(failedIds);
          }}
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
                        <Link
                          to="/w/$workspaceId/tickets/$ticketKey"
                          params={{ workspaceId, ticketKey: row.key }}
                          className={styles.plainLink}
                        >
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

function EntrySyncStatus({ entry }: { entry: TimeEntry }) {
  if (entry.endedAt === null) return <StatusMark kind="progress">Running</StatusMark>;
  if (entry.syncStatus === 'synced') return <StatusMark kind="success">Sent to Jira</StatusMark>;
  if (entry.syncStatus === 'modified') {
    return <StatusMark kind="attention">Modified (will update worklog)</StatusMark>;
  }
  return <StatusMark kind="idle">Not sent</StatusMark>;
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
    const startedAt = fromDateTimeLocal(startLocal);
    const endedAt = endLocal ? fromDateTimeLocal(endLocal) : null;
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
          ...(modal.entry.worklogId ? {} : { ticketKey: keyCheck.data }),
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
          disabled={isEdit && Boolean(modal.entry.worklogId)}
          hint={
            isEdit && modal.entry.worklogId
              ? 'Already logged to Jira on this ticket; editing duration or note will update that worklog.'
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

function SendWorklogsDialog({
  workspaceId,
  entries,
  connections,
  onClose,
  onDone,
}: {
  workspaceId: string;
  entries: TimeEntry[];
  connections: { id: string; label: string; site: string }[];
  onClose: () => void;
  onDone: (results: WorklogSendOutcome[]) => void;
}) {
  const [connectionId, setConnectionId] = useState(connections[0]?.id ?? '');
  const send = useHubMutation(sendWorklogsRoute, ({ results }) => onDone(results));
  const chosen = connections.find((c) => c.id === connectionId) ?? connections[0];
  const label =
    entries.length === 1 ? 'Send 1 worklog to Jira' : `Send ${entries.length} worklogs to Jira`;

  return (
    <ConfirmDialog
      title={`Send ${entries.length} ${entries.length === 1 ? 'worklog' : 'worklogs'} to Jira?`}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      confirm={{ label, icon: Send }}
      pending={send.isPending}
      problem={send.error?.message}
      onConfirm={() =>
        send.mutate({
          params: { workspaceId },
          body: { entryIds: entries.map((entry) => entry.id), connectionId },
        })
      }
    >
      <p>
        These entries will be sent to Jira on <strong>{chosen?.site}</strong>. Already-sent entries
        with edits update their existing Jira worklog rather than creating a second one.
      </p>
      {connections.length > 1 && (
        <Select
          label="Jira site"
          options={connections.map((c) => ({ value: c.id, label: `${c.label} (${c.site})` }))}
          value={connectionId}
          onChange={setConnectionId}
        />
      )}
      <ul className={styles.previewList}>
        {entries.map((entry) => (
          <li key={entry.id} className={styles.previewItem}>
            <span>
              <code className={styles.mono}>{entry.ticketKey}</code>{' '}
              {entry.worklogId ? '(update existing worklog)' : '(new worklog)'}
              {entry.comment ? ` — ${entry.comment}` : ''}
            </span>
            <strong className={styles.tabular}>
              {formatTracked(entryElapsedSeconds(entry, Date.now()))}
            </strong>
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}

function WorklogOutcomeNotice({
  results,
  onRetryFailed,
  onDismiss,
}: {
  results: WorklogSendOutcome[];
  onRetryFailed: (failedIds: string[]) => void;
  onDismiss: () => void;
}) {
  const succeeded = results.filter(
    (item) =>
      item.outcome === 'created' || item.outcome === 'updated' || item.outcome === 'skipped',
  );
  const failed = results.filter((item) => item.outcome === 'failed');

  if (failed.length === 0) {
    return (
      <Notice
        kind="info"
        title={`Sent ${succeeded.length} ${succeeded.length === 1 ? 'worklog' : 'worklogs'} to Jira`}
      >
        <Button variant="quiet" onClick={onDismiss}>
          Dismiss
        </Button>
      </Notice>
    );
  }

  return (
    <Notice
      kind="warning"
      title={
        succeeded.length > 0
          ? `${succeeded.length} sent to Jira, ${failed.length} failed`
          : `${failed.length} ${failed.length === 1 ? 'worklog' : 'worklogs'} could not be sent`
      }
    >
      <ul className={styles.readOnlyList}>
        {failed.map((item) => (
          <li key={item.entryId}>
            <code className={styles.mono}>{item.ticketKey || item.entryId}</code>: {item.problem}
          </li>
        ))}
      </ul>
      <div className={layout.actions}>
        <Button onClick={() => onRetryFailed(failed.map((item) => item.entryId))}>
          Retry failed ({failed.length})
        </Button>
        <Button variant="quiet" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </Notice>
  );
}
