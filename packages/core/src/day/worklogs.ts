import type { WorklogSendOutcome } from '@eng/contracts';
import type { Clock } from '../ports/clock';
import type { OpenIssueTracker } from '../ports/issue-tracker';
import type { StoredTimeEntry } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { listJiraConnections, openJiraAccount } from './jira-account';
import { entryDurationSeconds, formatDurationWords } from './time-math';
import { worklogFingerprint } from './timer';

/**
 * Sends chosen time entries to Jira as worklogs with strict idempotency:
 * - Already-synced unmodified entries are skipped (never sent twice).
 * - Modified entries that were previously synced update the existing Jira worklog (PUT).
 * - Each entry's worklog ID and fingerprint are persisted immediately after Jira accepts it,
 *   so partial failures leave already-sent entries synced and safe to retry.
 */
export async function sendWorklogs(
  workspace: WorkspaceContext,
  openIssueTracker: OpenIssueTracker,
  clock: Clock,
  input: { entryIds: string[]; connectionId?: string | undefined },
): Promise<Result<{ results: WorklogSendOutcome[] }>> {
  const connectionId = resolveJiraConnectionId(workspace, input.connectionId);
  if (!connectionId.ok) return connectionId;

  const account = openJiraAccount(workspace, openIssueTracker, connectionId.value);
  if (!account.ok) return account;
  const { tracker, site } = account.value;

  const uniqueIds = [...new Set(input.entryIds)];
  const results: WorklogSendOutcome[] = [];

  for (const entryId of uniqueIds) {
    const entry = workspace.timeEntries.find(entryId);
    if (!entry) {
      results.push({
        entryId,
        ticketKey: '',
        outcome: 'failed',
        worklogId: null,
        problem: 'Time entry not found in this workspace.',
      });
      continue;
    }

    if (entry.endedAt === null) {
      results.push({
        entryId,
        ticketKey: entry.ticketKey,
        outcome: 'failed',
        worklogId: entry.worklog?.id ?? null,
        problem: 'Stop the running timer before sending this entry to Jira.',
      });
      continue;
    }

    const durationSeconds = entryDurationSeconds(entry, Date.parse(entry.endedAt));
    if (durationSeconds < 60) {
      results.push({
        entryId,
        ticketKey: entry.ticketKey,
        outcome: 'failed',
        worklogId: entry.worklog?.id ?? null,
        problem: 'Jira requires worklogs to be at least 1 minute.',
      });
      continue;
    }

    const fingerprint = worklogFingerprint(entry);
    if (entry.worklog && entry.worklog.fingerprint === fingerprint) {
      results.push({
        entryId,
        ticketKey: entry.ticketKey,
        outcome: 'skipped',
        worklogId: entry.worklog.id,
        problem: null,
      });
      continue;
    }

    const payload = {
      startedAt: entry.startedAt,
      timeSpentSeconds: durationSeconds,
      comment: entry.comment,
    };

    const isUpdate = entry.worklog !== null;
    const response = isUpdate
      ? await tracker.updateWorklog(entry.ticketKey, entry.worklog?.id ?? '', payload)
      : await tracker.addWorklog(entry.ticketKey, payload);

    if (!response.ok) {
      workspace.audit.record(
        'worklog_not_sent',
        `${entry.ticketKey} on ${site}: ${response.problem.message}`,
      );
      results.push({
        entryId,
        ticketKey: entry.ticketKey,
        outcome: 'failed',
        worklogId: entry.worklog?.id ?? null,
        problem: response.problem.message,
      });
      continue;
    }

    const syncedAt = clock.now().toISOString();
    const updatedEntry: StoredTimeEntry = {
      ...entry,
      worklog: {
        id: response.value.id,
        connectionId: connectionId.value,
        syncedAt,
        fingerprint,
      },
    };
    const durationLabel = formatDurationWords(durationSeconds);
    workspace.atomically(() => {
      workspace.timeEntries.save(updatedEntry);
      workspace.audit.record(
        isUpdate ? 'worklog_updated' : 'worklog_sent',
        `${entry.ticketKey}: ${durationLabel} on ${site}`,
      );
    });

    results.push({
      entryId,
      ticketKey: entry.ticketKey,
      outcome: isUpdate ? 'updated' : 'created',
      worklogId: response.value.id,
      problem: null,
    });
  }

  return done({ results });
}

function resolveJiraConnectionId(
  workspace: WorkspaceContext,
  requested?: string | undefined,
): Result<string> {
  if (requested) return done(requested);
  const jiraConnections = listJiraConnections(workspace);
  if (jiraConnections.length === 0) {
    return refused('invalid', 'Connect a Jira site in Connections before sending worklogs.');
  }
  const first = jiraConnections[0];
  if (jiraConnections.length === 1 && first) return done(first.connection.id);
  return refused('invalid', 'Choose which Jira connection to send worklogs to.');
}
