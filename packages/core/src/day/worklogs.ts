import type { WorklogSendOutcome, WorklogToSend } from '@eng/contracts';
import { newId } from '../new-id';
import { createOneAtATime } from '../one-at-a-time';
import type { Clock } from '../ports/clock';
import type {
  IssueTracker,
  IssueTrackerProblem,
  OpenIssueTracker,
  WorklogInput,
} from '../ports/issue-tracker';
import type { StoredTimeEntry, StoredWorklogAttempt } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { connectionAt, openJiraAccount, siteHostOf } from './jira-account';
import { entryDurationSeconds, formatDurationWords } from './time-math';
import { isBound, syncStatusOf, worklogFingerprint } from './timer';

/** How long Jira may still be saving a worklog after the hub stopped hearing from it. */
const settleMs = 2 * 60_000;

type Outcome = Pick<WorklogSendOutcome, 'outcome' | 'worklogId' | 'problem'>;

export type WorklogSender = ReturnType<typeof createWorklogSender>;

/**
 * Sends time entries to Jira. Every try to add a worklog is saved first and marks the worklog, so
 * after a crash or a lost answer the hub looks for it in Jira instead of adding a second one.
 */
export function createWorklogSender({
  openIssueTracker,
  clock,
}: {
  openIssueTracker: OpenIssueTracker;
  clock: Clock;
}) {
  const entries = createOneAtATime();

  async function send(
    workspace: WorkspaceContext,
    shown: WorklogToSend[],
  ): Promise<Result<{ results: WorklogSendOutcome[] }>> {
    for (const item of shown) {
      const checked = findAsShown(workspace, item);
      if (!checked.ok) return checked;
    }
    const results: WorklogSendOutcome[] = [];
    for (const item of shown) {
      const outcome = await entries.run(
        workspace,
        item.entryId,
        () => sendOne(workspace, item),
        () => failed('This entry is being sent right now.'),
      );
      results.push({ entryId: item.entryId, ticketKey: item.ticketKey, ...outcome });
    }
    return done({ results });
  }

  async function sendOne(workspace: WorkspaceContext, shown: WorklogToSend): Promise<Outcome> {
    // The user may have gone on editing while the entries before it were sent.
    const found = findAsShown(workspace, shown);
    if (!found.ok) return failed(found.problem.message);
    const entry = found.value;
    if (entry.worklog && syncStatusOf(entry) === 'synced') {
      return { outcome: 'skipped', worklogId: entry.worklog.id, problem: null };
    }
    const seconds = entryDurationSeconds(entry, clock.now().getTime());
    if (seconds < 60) return failed('Jira only takes worklogs of at least 1 minute.', entry);
    if (isBound(entry) && entry.site && !connectionAt(workspace, entry.site)) {
      const host = siteHostOf(entry.site.address);
      return failed(`It was sent to ${host}, which is not connected any more.`, entry);
    }
    const account = openJiraAccount(workspace, openIssueTracker, shown.connectionId);
    if (!account.ok) return failed(account.problem.message, entry);

    const { tracker, address, site } = account.value;
    const sending: Sending = {
      workspace,
      tracker,
      entry,
      content: {
        startedAt: entry.startedAt,
        timeSpentSeconds: seconds,
        comment: entry.comment,
      },
      site: { connectionId: shown.connectionId, address },
      subject: `${entry.ticketKey}: ${formatDurationWords(seconds)} on ${site}`,
    };
    if (entry.worklog) return update(sending, entry.worklog.id);
    return entry.attempt
      ? settle(sending, entry.attempt, shown.sendAgain ?? false)
      : add(sending, newId());
  }

  /** Finds out what became of an earlier try before anything is sent again. */
  async function settle(
    sending: Sending,
    attempt: StoredWorklogAttempt,
    sendAgain: boolean,
  ): Promise<Outcome> {
    const { workspace, entry } = sending;
    const looked = await lookFor(sending, attempt);
    if (!looked.ok) {
      return unconfirmed(
        sending,
        `The hub could not look in Jira whether an earlier try was saved, so nothing was sent. ${looked.problem.message}`,
      );
    }
    const { ours, alike } = looked.value;
    if (ours) {
      if (attempt.fingerprint === worklogFingerprint(entry)) return added(sending, ours);
      const worklog = { id: ours, syncedAt: attempt.at, fingerprint: attempt.fingerprint };
      patch(workspace, entry.id, { worklog, attempt: null });
      return update(sending, ours);
    }
    if (!sendAgain) {
      if (alike) {
        return unconfirmed(
          sending,
          'Jira has a worklog with the same start and length, but the hub can’t tell whether it is this one. Look in Jira before you send it again.',
        );
      }
      if (clock.now().getTime() - Date.parse(attempt.at) < settleMs) {
        return unconfirmed(
          sending,
          'It is not in Jira yet, but Jira may still be saving it. Try again in two minutes.',
        );
      }
    }
    return add(sending, attempt.id);
  }

  async function add(sending: Sending, marker: string): Promise<Outcome> {
    const { workspace, tracker, entry, content, site } = sending;
    const attempt = {
      id: marker,
      at: clock.now().toISOString(),
      fingerprint: worklogFingerprint(entry),
    };
    patch(workspace, entry.id, { site, attempt });
    const response = await tracker.addWorklog(entry.ticketKey, content, marker);
    if (response.ok) return added(sending, response.value.id);
    if (isRefusal(response.problem)) {
      patch(workspace, entry.id, { site: entry.site, attempt: entry.attempt });
      return notSent(sending, response.problem.message);
    }
    const looked = await lookFor(sending, attempt);
    if (looked.ok && looked.value.ours) return added(sending, looked.value.ours);
    return unconfirmed(
      sending,
      `${response.problem.message} It may have been saved all the same. The next try looks for it first.`,
    );
  }

  /** The same worklog is written whole, so doing this again does no harm. */
  async function update(sending: Sending, worklogId: string): Promise<Outcome> {
    const { workspace, tracker, entry, content, site } = sending;
    const before = workspace.timeEntries.find(entry.id)?.worklog ?? null;
    if (before) patch(workspace, entry.id, { worklog: { ...before, fingerprint: null } });
    const response = await tracker.updateWorklog(entry.ticketKey, worklogId, content);
    if (!response.ok) {
      if (isRefusal(response.problem)) patch(workspace, entry.id, { worklog: before });
      return { ...notSent(sending, response.problem.message), worklogId };
    }
    return finish(sending, site, worklogId, 'updated');
  }

  function added(sending: Sending, worklogId: string): Outcome {
    return finish(sending, sending.site, worklogId, 'created');
  }

  function finish(
    { workspace, entry, subject }: Sending,
    site: StoredTimeEntry['site'],
    worklogId: string,
    outcome: 'created' | 'updated',
  ): Outcome {
    const isKept = workspace.atomically(() => {
      workspace.audit.record(outcome === 'created' ? 'worklog_sent' : 'worklog_updated', subject);
      return patch(workspace, entry.id, {
        site,
        attempt: null,
        worklog: {
          id: worklogId,
          syncedAt: clock.now().toISOString(),
          fingerprint: worklogFingerprint(entry),
        },
      });
    });
    const problem = isKept
      ? null
      : 'You deleted this entry here while it was being sent. Its worklog is still in Jira.';
    return { outcome, worklogId, problem };
  }

  return { send };
}

interface Sending {
  workspace: WorkspaceContext;
  tracker: IssueTracker;
  /** As it is being sent. By the time Jira answers, the saved one may be different. */
  entry: StoredTimeEntry;
  content: WorklogInput;
  site: NonNullable<StoredTimeEntry['site']>;
  /** For the audit log. */
  subject: string;
}

/** Changes only what is given, so that edits made in the meantime are kept. */
function patch(
  { timeEntries }: WorkspaceContext,
  entryId: string,
  change: Partial<Pick<StoredTimeEntry, 'site' | 'worklog' | 'attempt'>>,
): boolean {
  const current = timeEntries.find(entryId);
  if (!current) return false;
  timeEntries.save({ ...current, ...change });
  return true;
}

/** Refuses anything but what is saved, so that nobody sends what they did not see. */
function findAsShown(workspace: WorkspaceContext, shown: WorklogToSend): Result<StoredTimeEntry> {
  const entry = workspace.timeEntries.find(shown.entryId);
  if (!entry) {
    return refused(
      'not_found',
      `The entry on ${shown.ticketKey} is not in this workspace any more. Nothing was sent for it.`,
    );
  }
  const isSame =
    entry.ticketKey === shown.ticketKey &&
    entry.endedAt !== null &&
    worklogFingerprint(entry) === worklogFingerprint(shown);
  const connection = entry.site && connectionAt(workspace, entry.site);
  const goesToSamePlace =
    (entry.worklog?.id ?? null) === shown.worklogId &&
    (!connection || connection.id === shown.connectionId);
  // One that is already in Jira as shown needs nothing, wherever the user thought it would go.
  if (isSame && (goesToSamePlace || syncStatusOf(entry) === 'synced')) return done(entry);
  return refused(
    'conflict',
    `The entry on ${entry.ticketKey} changed since this list was shown. Nothing was sent for it. Close this and check it again.`,
  );
}

/** With any other problem, Jira may have done it. */
function isRefusal({ kind, neverSent }: IssueTrackerProblem): boolean {
  return neverSent === true || (kind !== 'unreachable' && kind !== 'unexpected');
}

async function lookFor(
  { tracker, entry }: Sending,
  attempt: StoredWorklogAttempt,
): Promise<
  | { ok: true; value: { ours: string | null; alike: boolean } }
  | { ok: false; problem: IssueTrackerProblem }
> {
  const listed = await tracker.listWorklogs(entry.ticketKey);
  if (!listed.ok) return listed;
  // The entry may have been edited since that try.
  const tried = JSON.parse(attempt.fingerprint);
  const second = (iso: string) => Math.floor(Date.parse(iso) / 1_000);
  return {
    ok: true,
    value: {
      ours: listed.value.find((worklog) => worklog.marker === attempt.id)?.id ?? null,
      alike: listed.value.some(
        (worklog) =>
          worklog.marker === null &&
          worklog.timeSpentSeconds === tried.durationSeconds &&
          second(worklog.startedAt) === second(tried.startedAt),
      ),
    },
  };
}

function failed(problem: string, entry?: StoredTimeEntry): Outcome {
  return { outcome: 'failed', worklogId: entry?.worklog?.id ?? null, problem };
}

function notSent({ workspace, subject }: Sending, problem: string): Outcome {
  workspace.audit.record('worklog_not_sent', `${subject}. ${problem}`);
  return failed(problem);
}

function unconfirmed({ workspace, subject }: Sending, problem: string): Outcome {
  workspace.audit.record('worklog_unconfirmed', `${subject}. ${problem}`);
  return { outcome: 'unconfirmed', worklogId: null, problem };
}
