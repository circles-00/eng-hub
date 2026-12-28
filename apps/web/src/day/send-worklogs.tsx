import {
  sendWorklogsRoute,
  type TimeEntry,
  type TimeSummary,
  type WorklogSendOutcome,
} from '@eng/contracts';
import { Button, Checkbox, ConfirmDialog, Notice, Select } from '@eng/ui';
import { Send } from 'lucide-react';
import { useState } from 'react';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import styles from './day.module.css';
import { entryElapsedSeconds, formatTimeRange, formatTracked } from './format-duration';

const countWorklogs = (count: number) => `${count} ${count === 1 ? 'worklog' : 'worklogs'}`;

interface SendWorklogsDialogProps {
  workspaceId: string;
  /** As they were when the dialog opened. The hub refuses them if they changed since. */
  entries: TimeEntry[];
  connections: TimeSummary['jiraConnections'];
  onClose: () => void;
  onDone: (results: WorklogSendOutcome[]) => void;
  /** What is on the page may be out of date. */
  onProblem: () => void;
}

export function SendWorklogsDialog({
  workspaceId,
  entries,
  connections,
  onClose,
  onDone,
  onProblem,
}: SendWorklogsDialogProps) {
  const [connectionId, setConnectionId] = useState(connections[0]?.id ?? '');
  const [sendAgain, setSendAgain] = useState<string[]>([]);
  const send = useHubMutation(sendWorklogsRoute, ({ results }) => onDone(results));
  const chosen = connections.find(({ id }) => id === connectionId);
  const hostOf = ({ site }: TimeEntry) => site?.host ?? chosen?.site ?? '';
  const hosts = [...new Set(entries.map(hostOf))];
  const withoutSite = entries.filter(({ site }) => !site);
  const isChanged = send.error?.code === 'conflict' || send.error?.code === 'not_found';

  function confirm() {
    send.mutate(
      {
        params: { workspaceId },
        body: {
          entries: entries.map((entry) => ({
            entryId: entry.id,
            ticketKey: entry.ticketKey,
            startedAt: entry.startedAt,
            endedAt: entry.endedAt ?? '',
            comment: entry.comment,
            worklogId: entry.worklogId,
            connectionId: entry.site?.connectionId ?? connectionId,
            sendAgain: sendAgain.includes(entry.id),
          })),
        },
      },
      { onError: onProblem },
    );
  }

  return (
    <ConfirmDialog
      title={`Send ${countWorklogs(entries.length)} to Jira?`}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      confirm={{ label: `Send ${countWorklogs(entries.length)} to Jira`, icon: Send }}
      pending={send.isPending}
      problem={isChanged ? undefined : send.error?.message}
      changed={isChanged ? send.error?.message : undefined}
      onConfirm={confirm}
    >
      <p>
        This is what Jira on <strong>{hosts.join(' and ')}</strong> gets. An entry that was sent
        before updates the worklog it has there.
      </p>
      {connections.length > 1 && withoutSite.length > 0 && (
        <Select
          label={
            withoutSite.length === entries.length ? 'Jira site' : 'Jira site for those without one'
          }
          options={connections.map(({ id, label, site }) => ({
            value: id,
            label: `${label} (${site})`,
          }))}
          value={connectionId}
          onChange={setConnectionId}
        />
      )}
      <ul className={styles.previewList}>
        {entries.map((entry) => (
          <li key={entry.id} className={styles.previewItem}>
            <span>
              <code className={styles.mono}>{entry.ticketKey}</code>{' '}
              {entry.worklogId ? 'Updates its worklog' : 'New worklog'}
              {connections.length > 1 && ` on ${hostOf(entry)}`}
            </span>
            <strong className={styles.tabular}>
              {formatTracked(entryElapsedSeconds(entry, Date.now()))}
            </strong>
            <span className={styles.previewLine}>
              {formatTimeRange(entry.startedAt, entry.endedAt)}
            </span>
            <span className={styles.previewLine}>{entry.comment || 'No note'}</span>
            {entry.syncStatus === 'unconfirmed' && (
              <div className={styles.previewLine}>
                <Checkbox
                  label="Send again if the hub can’t find it in Jira"
                  hint="Jira never confirmed an earlier try. If it is saved there after all, this adds a second worklog."
                  checked={sendAgain.includes(entry.id)}
                  onChange={({ target }) =>
                    setSendAgain((ids) =>
                      target.checked ? [...ids, entry.id] : ids.filter((id) => id !== entry.id),
                    )
                  }
                />
              </div>
            )}
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}

export function WorklogOutcomeNotice({
  results,
  onRetry,
  onDismiss,
}: {
  results: WorklogSendOutcome[];
  onRetry: (entryIds: string[]) => void;
  onDismiss: () => void;
}) {
  const failed = results.filter(({ outcome }) => outcome === 'failed');
  const unconfirmed = results.filter(({ outcome }) => outcome === 'unconfirmed');
  const toRetry = [...failed, ...unconfirmed].map(({ entryId }) => entryId);
  const sent = results.length - toRetry.length;
  const parts = [
    sent > 0 && `${countWorklogs(sent)} sent to Jira`,
    failed.length > 0 && `${failed.length} not sent`,
    unconfirmed.length > 0 && `${unconfirmed.length} not confirmed by Jira`,
  ].filter(Boolean);
  const problems = results.filter(({ problem }) => problem);

  return (
    <Notice
      kind={toRetry.length > 0 ? 'warning' : 'info'}
      title={parts.join(', ')}
      action={
        <div className={layout.actions}>
          {toRetry.length > 0 && (
            <Button onClick={() => onRetry(toRetry)}>Try again ({toRetry.length})</Button>
          )}
          <Button variant="quiet" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      }
    >
      {problems.length > 0 && (
        <ul className={styles.readOnlyList}>
          {problems.map(({ entryId, ticketKey, problem }) => (
            <li key={entryId}>
              <code className={styles.mono}>{ticketKey}</code> {problem}
            </li>
          ))}
        </ul>
      )}
    </Notice>
  );
}
