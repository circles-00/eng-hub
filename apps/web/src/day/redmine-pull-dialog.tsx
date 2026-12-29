import {
  type Connection,
  executeRedminePullRoute,
  planRedminePullRoute,
  type RedminePullCandidate,
  type RedminePullPlan,
  type RedminePullResult,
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
import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { callHub } from '../hub/call-hub';
import { slowMs } from '../hub/queries';
import styles from './day.module.css';
import { browserTimeZone, formatDay, formatTracked } from './format-duration';

interface RedminePullDialogProps {
  workspaceId: string;
  connection: Connection;
  scope: { scope: 'day'; date: string } | { scope: 'all' };
  onClose: () => void;
}

export function RedminePullDialog({
  workspaceId,
  connection,
  scope,
  onClose,
}: RedminePullDialogProps) {
  const queryClient = useQueryClient();
  const [plan, setPlan] = useState<RedminePullPlan>();
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [result, setResult] = useState<RedminePullResult>();

  const loadPlan = useMutation({
    mutationFn: () =>
      callHub(
        planRedminePullRoute,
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
      setSelected(new Set(data.entriesToImport.map((e) => e.redmineTimeEntryId)));
    },
  });

  useEffect(() => {
    loadPlan.mutate();
  }, [loadPlan.mutate]);

  const execute = useMutation({
    mutationFn: () => {
      const chosen = (plan?.entriesToImport ?? []).filter(
        (e): e is RedminePullCandidate & { issueId: number; issueUrl: string } =>
          selected.has(e.redmineTimeEntryId) && e.issueId !== null && e.issueUrl !== null,
      );
      return callHub(
        executeRedminePullRoute,
        {
          params: { workspaceId, connectionId: connection.id },
          body: {
            entries: chosen.map((e) => ({
              redmineTimeEntryId: e.redmineTimeEntryId,
              issueId: e.issueId,
              issueUrl: e.issueUrl,
              ticketKey: e.ticketKey,
              ticketSummary: e.ticketSummary,
              spentOn: e.spentOn,
              seconds: e.seconds,
              comments: e.comments,
              matchedLocalEntryId: e.matchedLocalEntryId,
            })),
          },
        },
        undefined,
        slowMs,
      );
    },
    onSuccess(data) {
      setResult(data);
      void queryClient.invalidateQueries();
    },
  });

  const title =
    scope.scope === 'day'
      ? `Pull ${formatDay(scope.date)} from ${connection.label}`
      : `Pull all time from ${connection.label}`;

  const allEntries = plan?.entriesToImport ?? [];
  const allSelected = allEntries.length > 0 && selected.size === allEntries.length;

  function toggleAll() {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(allEntries.map((e) => e.redmineTimeEntryId)));
  }

  function toggle(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const selectedEntries = allEntries.filter((e) => selected.has(e.redmineTimeEntryId));
  const overrideCount = selectedEntries.filter((e) => e.matchedLocalEntryId !== null).length;
  const newCount = selectedEntries.length - overrideCount;
  const selectedSeconds = selectedEntries.reduce((sum, e) => sum + e.seconds, 0);

  return (
    <Dialog
      title={title}
      description="Matched local entries are linked and locked in place. Unmatched local entries stay untouched."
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
            <Button
              variant="approve"
              icon={Download}
              disabled={selected.size === 0 || loadPlan.isPending}
              pending={execute.isPending}
              onClick={() => execute.mutate()}
            >
              {selected.size > 0
                ? `Sync ${selected.size} ${selected.size === 1 ? 'entry' : 'entries'} (${formatTracked(selectedSeconds)})`
                : 'Sync entries'}
            </Button>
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
              <ListPlaceholder label="Reading time entries from Redmine" rows={5} />
            </div>
          </>
        )}
        {loadPlan.error && <Notice kind="error" title={loadPlan.error.message} />}
        {execute.error && <Notice kind="error" title={execute.error.message} />}

        {result && (
          <Notice
            kind="info"
            title={`Synced ${result.importedCount + result.linkedCount} ${result.importedCount + result.linkedCount === 1 ? 'entry' : 'entries'} from ${connection.label}`}
          >
            {result.linkedCount > 0 && (
              <p>
                {result.linkedCount} matching local{' '}
                {result.linkedCount === 1 ? 'entry was' : 'entries were'} linked and locked in
                place.
              </p>
            )}
            {result.importedCount > 0 && (
              <p>
                {result.importedCount} new{' '}
                {result.importedCount === 1 ? 'entry was' : 'entries were'} imported.
              </p>
            )}
            {result.skippedCount > 0 && (
              <p>{result.skippedCount} entries were already synced and left untouched.</p>
            )}
          </Notice>
        )}

        {plan && !result && (
          <>
            <dl className={styles.pullSummary}>
              <div>
                <dt>Already synced</dt>
                <dd>{plan.alreadySyncedCount}</dd>
              </div>
              <div>
                <dt>Will override local</dt>
                <dd>{overrideCount}</dd>
              </div>
              <div>
                <dt>New from Redmine</dt>
                <dd>{newCount}</dd>
              </div>
              <div>
                <dt>Local kept as-is</dt>
                <dd>
                  {plan.untouchedLocalCount}
                  {plan.untouchedLocalSeconds > 0 && (
                    <span className={styles.pullSummarySub}>
                      ({formatTracked(plan.untouchedLocalSeconds)})
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Total to sync</dt>
                <dd>
                  {formatTracked(selectedSeconds)}
                  <span className={styles.pullSummarySub}>({selected.size})</span>
                </dd>
              </div>
            </dl>

            {plan.entriesToImport.length === 0 ? (
              <EmptyState title="Nothing new to pull">
                All your Redmine time entries for this period are already synced in the hub.
              </EmptyState>
            ) : (
              <div className={styles.dialogSection}>
                <div className={styles.dialogSectionHead}>
                  <span className={styles.dialogSectionTitle}>
                    Remote entries ({selected.size} of {allEntries.length} selected)
                  </span>
                </div>
                <div className={styles.syncTableWrap}>
                  <table className={styles.syncTable}>
                    <thead>
                      <tr>
                        <th className={styles.syncCheckCell}>
                          <input
                            type="checkbox"
                            className={styles.syncCheck}
                            aria-label="Select all entries"
                            checked={allSelected}
                            onChange={toggleAll}
                          />
                        </th>
                        <th>Date</th>
                        <th>Ticket</th>
                        <th>Hours</th>
                        <th>Activity</th>
                        <th>Comment</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.entriesToImport.map((entry) => {
                        const isChecked = selected.has(entry.redmineTimeEntryId);
                        return (
                          <tr
                            key={entry.redmineTimeEntryId}
                            className={isChecked ? undefined : styles.syncRowMuted}
                          >
                            <td className={styles.syncCheckCell}>
                              <input
                                type="checkbox"
                                className={styles.syncCheck}
                                aria-label={`Sync ${entry.ticketKey} on ${entry.spentOn}`}
                                checked={isChecked}
                                onChange={() => toggle(entry.redmineTimeEntryId)}
                              />
                            </td>
                            <td className={styles.syncDateCell}>{formatDay(entry.spentOn)}</td>
                            <td>
                              <div className={styles.syncTicketStack}>
                                <div className={styles.syncTicketCell}>
                                  <code className={styles.mono}>{entry.ticketKey}</code>
                                  {entry.issueId && entry.issueUrl && (
                                    <ExternalLink href={entry.issueUrl}>
                                      #{entry.issueId}
                                    </ExternalLink>
                                  )}
                                </div>
                                {entry.issueSubject && (
                                  <span className={styles.syncTicketSub} title={entry.issueSubject}>
                                    {entry.issueSubject}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className={styles.syncHoursCell}>{formatTracked(entry.seconds)}</td>
                            <td className={styles.syncDateCell}>{entry.activityName}</td>
                            <td className={styles.syncCommentCell}>
                              {entry.comments || <span className={styles.muted}>—</span>}
                            </td>
                            <td className={styles.syncActionCell}>
                              {entry.matchedLocalEntryId ? (
                                <StatusMark kind="progress">Override local</StatusMark>
                              ) : (
                                <StatusMark kind="idle">Import new</StatusMark>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
