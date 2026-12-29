import type { Clock } from '../ports/clock';
import type { ChangeRef, Forge, ForgeResult, ForgeThread, OpenForge } from '../ports/forge';
import type { StoredChange } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { isForEveryRequest, openAccount } from './account';
import { isHidden } from './change-state';
import { lastAnswerIn, readFeedback, waitingComments, wordsOf } from './unresolved';

/** GitHub takes four requests for each at most. */
const mostPerRound = 10;
/** While the user looks at the list of their changes. */
const mostForList = 60;
const atOnce = 4;
const longestPreview = 180;
/** Settling a comment doesn't always count as an update of the change. */
const lookAgainMs = 30 * 60_000;

export const toPreview = (body: string) => {
  const line = wordsOf(body);
  return line.length > longestPreview ? `${line.slice(0, longestPreview - 1).trimEnd()}…` : line;
};

/** The commits are asked for only when a comment waits for one. */
export async function readAnsweredAt(
  forge: Forge,
  ref: ChangeRef,
  threads: readonly ForgeThread[],
): Promise<ForgeResult<string | null>> {
  if (waitingComments(threads).length === 0) return { ok: true, value: null };
  const commits = await forge.readCommits(ref);
  return commits.ok ? { ok: true, value: lastAnswerIn(commits.value) } : commits;
}

/**
 * Reads the comments on the user's own changes, so that they are known before the user opens one.
 * Asks only about changes that were updated since, and only a few each time. When the user looks at
 * them, or asks for news, it asks about all.
 */
export async function refreshFeedback(
  workspace: WorkspaceContext,
  { openForge, clock }: { openForge: OpenForge; clock: Clock },
  connectionId: string,
  { isUrgent, isWatched }: { isUrgent: boolean; isWatched: boolean },
): Promise<void> {
  const lists = workspace.changeLists.find(connectionId);
  if (!lists || (lists.problem && isForEveryRequest(lists.problem))) return;

  const now = clock.now().getTime();
  const isDue = (change: StoredChange) => {
    const known = readFeedback(workspace, change);
    if (!known) return true;
    const { readAt, updatedAt, threads } = known;
    if (updatedAt !== change.listed.updatedAt) return isUrgent || !isWaiting(change, now);
    return (
      waitingComments(threads).length > 0 && (isUrgent || now - Date.parse(readAt) >= lookAgainMs)
    );
  };
  const due = lists.mine
    .flatMap((id) => workspace.changes.find(id) ?? [])
    .filter((change) => !isHidden(change) && isDue(change))
    // The ones that wait longest first, so that each has its turn.
    .sort((a, b) => (a.feedback?.readAt ?? '').localeCompare(b.feedback?.readAt ?? ''))
    .slice(0, isUrgent || isWatched ? mostForList : mostPerRound);
  if (due.length === 0) return;
  const account = openAccount(workspace, openForge, connectionId);
  if (!account.ok) return;

  const readNext = async () => {
    for (let change = due.shift(); change; change = due.shift()) {
      const threads = await account.value.readThreads(change.listed);
      const answered = threads.ok
        ? await readAnsweredAt(account.value, change.listed, threads.value)
        : threads;
      // It may have changed, or be gone, since the forge was asked.
      const current = workspace.changes.find(change.id);
      if (!current) continue;
      if (!answered.ok && isForEveryRequest(answered.problem)) {
        due.length = 0;
        const latest = workspace.changeLists.find(connectionId);
        if (latest) workspace.changeLists.save({ ...latest, problem: answered.problem });
        return;
      }
      const before = readFeedback(workspace, current);
      const isRead = threads.ok && answered.ok;
      workspace.changes.save({
        ...current,
        feedback: {
          readAt: clock.now().toISOString(),
          updatedAt: isRead ? change.listed.updatedAt : null,
          threads: shortened(isRead ? threads.value : (before?.threads ?? [])),
          answeredAt: isRead ? answered.value : (before?.answeredAt ?? null),
        },
      });
    }
  };
  await Promise.all(Array.from({ length: atOnce }, readNext));
}

/** The last try failed for this change alone. It isn't asked for again each time. */
function isWaiting({ feedback }: StoredChange, now: number): boolean {
  return feedback?.updatedAt === null && now - Date.parse(feedback.readAt) < lookAgainMs;
}

/** Only what tells whether a thread waits for the user, and what it is about. */
function shortened(threads: readonly ForgeThread[]): ForgeThread[] {
  const last = new Map(waitingComments(threads).map((comment) => [comment.threadId, comment]));
  return threads.flatMap((thread) => {
    const comment = last.get(thread.id);
    if (!comment) return [];
    const { threadId: _, ...kept } = comment;
    return [{ ...thread, comments: [{ ...kept, body: toPreview(kept.body) }] }];
  });
}
