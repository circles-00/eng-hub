import {
  type Connection,
  executeRedminePushRoute,
  planRedminePushRoute,
  type RedminePushPlan,
  type RedminePushResult,
} from '@eng/contracts';
import {
  Button,
  Dialog,
  EmptyState,
  ExternalLink,
  ListPlaceholder,
  Notice,
  StatusMark,
} from '@eng/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Upload } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { callHub } from '../hub/call-hub';
import { slowMs } from '../hub/queries';
import styles from './day.module.css';
import { browserTimeZone, formatDay, formatTracked } from './format-duration';

interface RedminePushDialogProps {
  workspaceId: string;
  connection: Connection;
  scope: { scope: 'day'; date: string } | { scope: 'all' };
  onClose: () => void;
  onPullFirst?: (() => void) | undefined;
}

interface EditableIssue {
  ticketKey: string;
  subject: string;
  projectId: number;
  trackerId: number | undefined;
}

interface EditableEntry {
  entryId: string;
  ticketKey: string;
  spentOn: string;
  seconds: number;
  hours: number;
  comment: string;
  activityId: number;
  included: boolean;
  redmineIssueId: number | null;
  redmineIssueUrl: string | null;
  redmineIssueSubject: string | null;
  existingRedmineHoursOnDay: number;
}

export function RedminePushDialog({
  workspaceId,
  connection,
  scope,
  onClose,
  onPullFirst,
}: RedminePushDialogProps) {
  const queryClient = useQueryClient();
  const [plan, setPlan] = useState<RedminePushPlan>();
  const [issuesByKey, setIssuesByKey] = useState<Record<string, EditableIssue>>({});
  const [entries, setEntries] = useState<EditableEntry[]>([]);
  const [result, setResult] = useState<RedminePushResult>();
  const [confirmedAll, setConfirmedAll] = useState(false);

  const loadPlan = useMutation({
    mutationFn: () =>
      callHub(
        planRedminePushRoute,
        {
          params: { workspaceId, connectionId: connection.id },
          body:
            scope.scope === 'day'
              ? { scope: 'day', date: scope.date, tz: browserTimeZone() }
              : { scope: 'all', tz: browserTimeZone() },
        },
        undefined,
        slowMs,
      ),
    onSuccess(data) {
      setPlan(data);
      const fallbackProject = data.meta.projects[0]?.id ?? 0;
      const fallbackActivity = data.meta.activities[0]?.id ?? 0;
      const issueMap: Record<string, EditableIssue> = {};
      for (const item of data.issuesToCreate) {
        issueMap[item.ticketKey] = {
          ticketKey: item.ticketKey,
          subject: item.subject,
          projectId: item.projectId ?? fallbackProject,
          trackerId: item.trackerId ?? data.meta.trackers[0]?.id,
        };
      }
      setIssuesByKey(issueMap);
      setEntries(
        data.entriesToPush.map((item) => ({
          entryId: item.entryId,
          ticketKey: item.ticketKey,
          spentOn: item.spentOn,
          seconds: item.seconds,
          hours: item.hours,
          comment: item.comment,
          activityId: item.activityId ?? fallbackActivity,
          included: true,
          redmineIssueId: item.redmineIssueId,
          redmineIssueUrl: item.redmineIssueUrl,
          redmineIssueSubject: item.redmineIssueSubject,
          existingRedmineHoursOnDay: item.existingRedmineHoursOnDay,
        })),
      );
    },
  });

  useEffect(() => {
    loadPlan.mutate();
  }, [loadPlan.mutate]);

  const selectedEntriesList = entries.filter((e) => e.included);
  const keysToCreate = new Set(
    selectedEntriesList
      .filter((e) => e.redmineIssueId === null && issuesByKey[e.ticketKey])
      .map((e) => e.ticketKey),
  );
  const selectedIssuesList = [...keysToCreate]
    .map((key) => issuesByKey[key])
    .filter((i): i is EditableIssue => i !== undefined && i.projectId > 0);

  const execute = useMutation({
    mutationFn: () =>
      callHub(
        executeRedminePushRoute,
        {
          params: { workspaceId, connectionId: connection.id },
          body: {
            issuesToCreate: selectedIssuesList.map((i) => ({
              ticketKey: i.ticketKey,
              subject: i.subject.trim(),
              projectId: i.projectId,
              ...(i.trackerId ? { trackerId: i.trackerId } : {}),
              assignToMe: true,
            })),
            entriesToPush: selectedEntriesList
              .filter((e) => e.activityId > 0)
              .map((e) => ({
                entryId: e.entryId,
                spentOn: e.spentOn,
                hours: e.hours,
                activityId: e.activityId,
                comment: e.comment,
              })),
          },
        },
        undefined,
        slowMs,
      ),
    onSuccess(data) {
      setResult(data);
      void queryClient.invalidateQueries();
    },
  });

  const blockedByUnpulled = (plan?.unpulledRemoteCount ?? 0) > 0;
  const selectedIssuesCount = selectedIssuesList.length;
  const selectedEntriesCount = selectedEntriesList.length;
  const selectedEntriesSeconds = selectedEntriesList.reduce((sum, e) => sum + e.seconds, 0);
  const allEntriesSelected = entries.length > 0 && selectedEntriesCount === entries.length;

  function toggleAllEntries() {
    const nextIncluded = !allEntriesSelected;
    setEntries((prev) => prev.map((item) => ({ ...item, included: nextIncluded })));
  }

  function updateIssue(ticketKey: string, patch: Partial<EditableIssue>) {
    setIssuesByKey((prev) => {
      const current = prev[ticketKey];
      if (!current) return prev;
      return { ...prev, [ticketKey]: { ...current, ...patch } };
    });
  }

  const needsBatchConfirm = scope.scope === 'all';
  const canConfirm =
    !result &&
    !loadPlan.isPending &&
    !blockedByUnpulled &&
    (!needsBatchConfirm || confirmedAll) &&
    selectedEntriesCount > 0;

  const confirmLabel =
    selectedIssuesCount > 0
      ? `Create ${selectedIssuesCount} ${selectedIssuesCount === 1 ? 'ticket' : 'tickets'} and push ${selectedEntriesCount} ${selectedEntriesCount === 1 ? 'entry' : 'entries'}`
      : `Push ${selectedEntriesCount} ${selectedEntriesCount === 1 ? 'entry' : 'entries'}`;

  const title =
    scope.scope === 'day'
      ? `Push ${formatDay(scope.date)} to ${connection.label}`
      : `Push all unsynced time to ${connection.label}`;

  const days = [...new Set(entries.map((e) => e.spentOn))].sort();
  const showDayGroups = days.length > 1;
  // Track which new tickets have already shown their inline create controls so multi-day duplicates don't repeat them.
  const firstEntryIdForNewKey = new Map<string, string>();
  for (const entry of entries) {
    if (entry.redmineIssueId === null && !firstEntryIdForNewKey.has(entry.ticketKey)) {
      firstEntryIdForNewKey.set(entry.ticketKey, entry.entryId);
    }
  }

  return (
    <Dialog
      title={title}
      description="Review entries below. Tickets marked Will create can have their title, project and tracker edited inline."
      open
      size="full"
      onOpenChange={onClose}
      actions={
        result ? (
          <Button variant="main" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            {blockedByUnpulled && onPullFirst ? (
              <Button variant="main" icon={Download} onClick={onPullFirst}>
                Pull from Redmine first
              </Button>
            ) : (
              <Button
                variant="approve"
                icon={Upload}
                disabled={!canConfirm}
                pending={execute.isPending}
                onClick={() => execute.mutate()}
              >
                {confirmLabel}
              </Button>
            )}
          </>
        )
      }
    >
      <div className={styles.dialogStack}>
        {loadPlan.isPending && (
          <>
            <div className={styles.skeletonSummary} aria-hidden>
              <div className={styles.skeletonBar} />
              <div className={styles.skeletonBar} />
              <div className={styles.skeletonBar} />
              <div className={styles.skeletonBar} />
            </div>
            <div className={styles.syncTableWrap}>
              <ListPlaceholder label="Cross-referencing tickets in Redmine" rows={5} />
            </div>
          </>
        )}
        {loadPlan.error && <Notice kind="error" title={loadPlan.error.message} />}
        {execute.error && <Notice kind="error" title={execute.error.message} />}

        {result && (
          <div className={styles.dialogStack}>
            <Notice
              kind={result.failed.length > 0 ? 'warning' : 'info'}
              title={`Created ${result.createdIssues.length} ${result.createdIssues.length === 1 ? 'ticket' : 'tickets'} and pushed ${result.pushedEntryIds.length} ${result.pushedEntryIds.length === 1 ? 'entry' : 'entries'}`}
            >
              {result.skippedEntryIds.length > 0 && (
                <p>{result.skippedEntryIds.length} already synced entries were left untouched.</p>
              )}
            </Notice>
            {result.failed.length > 0 && (
              <ul className={styles.readOnlyList}>
                {result.failed.map((f) => (
                  <li key={`${f.kind}-${f.id}`}>
                    <strong>{f.id}:</strong> {f.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {plan && !result && plan.entriesToPush.length === 0 && (
          <EmptyState title="Everything is already synced">
            There are no unsynced time entries in this scope.
          </EmptyState>
        )}

        {plan && !result && plan.entriesToPush.length > 0 && (
          <>
            <dl className={styles.pullSummary}>
              <div>
                <dt>New Redmine tickets</dt>
                <dd>{selectedIssuesCount}</dd>
              </div>
              <div>
                <dt>Entries to push</dt>
                <dd>
                  {selectedEntriesCount}
                  <span className={styles.pullSummarySub}>of {entries.length}</span>
                </dd>
              </div>
              <div>
                <dt>Total hours</dt>
                <dd>{formatTracked(selectedEntriesSeconds)}</dd>
              </div>
              <div>
                <dt>Unpulled remote</dt>
                <dd>{plan.unpulledRemoteCount}</dd>
              </div>
            </dl>

            {blockedByUnpulled ? (
              <Notice
                kind="warning"
                title={`Pull from Redmine first (${plan.unpulledRemoteCount} unsynced remote ${plan.unpulledRemoteCount === 1 ? 'entry' : 'entries'})`}
              >
                Redmine already has entries on {plan.unpulledRemoteDates.join(', ')} that are not
                synced in this hub yet. Pull them first so matching local entries are linked and
                nothing is duplicated.
              </Notice>
            ) : (
              <Notice
                kind="info"
                title="Time entries pushed to Redmine can’t be edited or deleted afterwards."
              >
                Review every ticket, duration, activity and comment below before confirming.
              </Notice>
            )}

            <div className={styles.dialogSection}>
              <div className={styles.syncTableWrap}>
                <table className={styles.syncTable}>
                  <thead>
                    <tr>
                      <th className={styles.syncCheckCell}>
                        <input
                          type="checkbox"
                          className={styles.syncCheck}
                          aria-label="Select all time entries"
                          checked={allEntriesSelected}
                          onChange={toggleAllEntries}
                        />
                      </th>
                      <th>Ticket</th>
                      <th>Hours</th>
                      <th>Activity</th>
                      <th>Comment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {days.map((day) => {
                      const dayEntries = entries.filter((e) => e.spentOn === day);
                      const daySelected = dayEntries.filter((e) => e.included);
                      const allDaySelected =
                        dayEntries.length > 0 && daySelected.length === dayEntries.length;
                      const daySeconds = daySelected.reduce((sum, e) => sum + e.seconds, 0);

                      function toggleDay() {
                        const nextIncluded = !allDaySelected;
                        setEntries((prev) =>
                          prev.map((item) =>
                            item.spentOn === day ? { ...item, included: nextIncluded } : item,
                          ),
                        );
                      }

                      return (
                        <Fragment key={day}>
                          {showDayGroups && (
                            <tr className={styles.syncGroupRow}>
                              <td className={styles.syncCheckCell}>
                                <input
                                  type="checkbox"
                                  className={styles.syncCheck}
                                  aria-label={`Select all entries on ${formatDay(day)}`}
                                  checked={allDaySelected}
                                  onChange={toggleDay}
                                />
                              </td>
                              <td colSpan={4}>
                                <div className={styles.syncGroupHeader}>
                                  <strong>{formatDay(day)}</strong>
                                  <span className={styles.dialogSectionMeta}>
                                    {daySelected.length} of {dayEntries.length} selected ·{' '}
                                    <strong>{formatTracked(daySeconds)}</strong>
                                  </span>
                                </div>
                              </td>
                            </tr>
                          )}
                          {dayEntries.map((entry) => {
                            const newIssue =
                              entry.redmineIssueId === null
                                ? issuesByKey[entry.ticketKey]
                                : undefined;
                            const showCreateFields =
                              newIssue !== undefined &&
                              firstEntryIdForNewKey.get(entry.ticketKey) === entry.entryId;

                            return (
                              <tr
                                key={entry.entryId}
                                className={entry.included ? undefined : styles.syncRowMuted}
                              >
                                <td className={styles.syncCheckCell}>
                                  <input
                                    type="checkbox"
                                    className={styles.syncCheck}
                                    aria-label={`Push ${entry.ticketKey} on ${entry.spentOn}`}
                                    checked={entry.included}
                                    onChange={(event) =>
                                      setEntries((prev) =>
                                        prev.map((item) =>
                                          item.entryId === entry.entryId
                                            ? { ...item, included: event.target.checked }
                                            : item,
                                        ),
                                      )
                                    }
                                  />
                                </td>
                                <td>
                                  <div className={styles.syncTicketStack}>
                                    <div className={styles.syncTicketCell}>
                                      <code className={styles.mono}>{entry.ticketKey}</code>
                                      {entry.redmineIssueId && entry.redmineIssueUrl ? (
                                        <ExternalLink href={entry.redmineIssueUrl}>
                                          #{entry.redmineIssueId}
                                        </ExternalLink>
                                      ) : (
                                        <StatusMark kind="progress">Will create</StatusMark>
                                      )}
                                      {entry.existingRedmineHoursOnDay > 0 && (
                                        <StatusMark kind="attention">
                                          {`${entry.existingRedmineHoursOnDay}h already in Redmine`}
                                        </StatusMark>
                                      )}
                                    </div>
                                    {entry.redmineIssueSubject && (
                                      <span
                                        className={styles.syncTicketSub}
                                        title={entry.redmineIssueSubject}
                                      >
                                        {entry.redmineIssueSubject}
                                      </span>
                                    )}
                                    {showCreateFields && newIssue && (
                                      <div className={styles.inlineCreateFields}>
                                        <input
                                          type="text"
                                          aria-label={`Redmine title for ${entry.ticketKey}`}
                                          className={styles.tableInput}
                                          value={newIssue.subject}
                                          onChange={(event) =>
                                            updateIssue(entry.ticketKey, {
                                              subject: event.target.value,
                                            })
                                          }
                                        />
                                        <div className={styles.inlineCreateSelects}>
                                          <select
                                            aria-label={`Project for ${entry.ticketKey}`}
                                            className={styles.tableSelect}
                                            value={newIssue.projectId}
                                            onChange={(event) =>
                                              updateIssue(entry.ticketKey, {
                                                projectId: Number(event.target.value),
                                              })
                                            }
                                          >
                                            {plan.meta.projects.map((p) => (
                                              <option key={p.id} value={p.id}>
                                                {p.name}
                                              </option>
                                            ))}
                                          </select>
                                          <select
                                            aria-label={`Tracker for ${entry.ticketKey}`}
                                            className={styles.tableSelect}
                                            value={newIssue.trackerId ?? ''}
                                            onChange={(event) =>
                                              updateIssue(entry.ticketKey, {
                                                trackerId: Number(event.target.value),
                                              })
                                            }
                                          >
                                            {plan.meta.trackers.map((t) => (
                                              <option key={t.id} value={t.id}>
                                                {t.name}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                </td>
                                <td className={styles.syncHoursCell}>
                                  {formatTracked(entry.seconds)}
                                </td>
                                <td>
                                  <select
                                    className={styles.tableSelect}
                                    value={entry.activityId}
                                    onChange={(event) =>
                                      setEntries((prev) =>
                                        prev.map((item) =>
                                          item.entryId === entry.entryId
                                            ? { ...item, activityId: Number(event.target.value) }
                                            : item,
                                        ),
                                      )
                                    }
                                  >
                                    {plan.meta.activities.map((a) => (
                                      <option key={a.id} value={a.id}>
                                        {a.name}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td>
                                  <input
                                    type="text"
                                    className={styles.tableInput}
                                    value={entry.comment}
                                    placeholder="Optional comment"
                                    onChange={(event) =>
                                      setEntries((prev) =>
                                        prev.map((item) =>
                                          item.entryId === entry.entryId
                                            ? { ...item, comment: event.target.value }
                                            : item,
                                        ),
                                      )
                                    }
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {needsBatchConfirm && !blockedByUnpulled && (
              <label className={styles.confirmCheck}>
                <input
                  type="checkbox"
                  className={styles.syncCheck}
                  checked={confirmedAll}
                  onChange={(event) => setConfirmedAll(event.target.checked)}
                />
                <span>
                  I reviewed all selected entries and understand they cannot be edited or deleted
                  after being pushed to Redmine.
                </span>
              </label>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
