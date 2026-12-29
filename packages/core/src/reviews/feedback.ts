import type { Clock } from '../ports/clock';
import type { ForgeThread, OpenForge } from '../ports/forge';
import type { StoredChange, StoredFeedback } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { isForEveryRequest, openAccount } from './account';
import { isHidden } from './change-state';

/** GitHub takes three requests for each. */
const mostPerRound = 10;
const atOnce = 2;
const mostComments = 50;
const longestPreview = 180;
/** Settling a comment doesn't always count as an update of the change. */
const lookAgainMs = 30 * 60_000;

/** What reviewers said on a change and is not settled, newest first. */
export function readFeedback({ details }: WorkspaceContext, change: StoredChange): StoredFeedback {
  const opened = details.find(change.id);
  const { feedback } = change;
  if (opened && (!feedback || opened.readAt >= feedback.readAt)) {
    return {
      readAt: opened.readAt,
      updatedAt: opened.detail.updatedAt,
      comments: toComments(opened.threads),
    };
  }
  return feedback ?? { readAt: '', updatedAt: null, comments: [] };
}

/**
 * Reads the comments on the user's own changes, so that they are known before the user opens one.
 * Asks only about changes that were updated since, and only a few each time.
 */
export async function refreshFeedback(
  workspace: WorkspaceContext,
  { openForge, clock }: { openForge: OpenForge; clock: Clock },
  connectionId: string,
  isUrgent: boolean,
): Promise<void> {
  const lists = workspace.changeLists.find(connectionId);
  if (!lists || (lists.problem && isForEveryRequest(lists.problem))) return;
  const account = openAccount(workspace, openForge, connectionId);
  if (!account.ok) return;

  const now = clock.now().getTime();
  const isDue = (change: StoredChange) => {
    const { readAt, updatedAt, comments } = readFeedback(workspace, change);
    if (updatedAt !== change.listed.updatedAt) return !isWaiting(change, now);
    return comments.length > 0 && (isUrgent || now - Date.parse(readAt) >= lookAgainMs);
  };
  const due = lists.mine
    .flatMap((id) => workspace.changes.find(id) ?? [])
    .filter((change) => !isHidden(change) && isDue(change))
    // The ones that wait longest first, so that each has its turn.
    .sort((a, b) => (a.feedback?.readAt ?? '').localeCompare(b.feedback?.readAt ?? ''))
    .slice(0, mostPerRound);

  const readNext = async () => {
    for (let change = due.shift(); change; change = due.shift()) {
      const threads = await account.value.readThreads(change.listed);
      // It may have changed, or be gone, since the forge was asked.
      const current = workspace.changes.find(change.id);
      if (!current) continue;
      if (!threads.ok && isForEveryRequest(threads.problem)) {
        due.length = 0;
        const latest = workspace.changeLists.find(connectionId);
        if (latest) workspace.changeLists.save({ ...latest, problem: threads.problem });
        return;
      }
      workspace.changes.save({
        ...current,
        feedback: {
          readAt: clock.now().toISOString(),
          updatedAt: threads.ok ? change.listed.updatedAt : null,
          comments: threads.ok
            ? toComments(threads.value)
            : readFeedback(workspace, current).comments,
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

function toComments(threads: readonly ForgeThread[]): StoredFeedback['comments'] {
  return threads
    .filter(({ resolved }) => !resolved)
    .flatMap(({ comments }) => comments)
    .flatMap(({ id, author, body, at, url, mine }) => {
      const preview = toPreview(body);
      return mine || !preview ? [] : [{ id, author, body: preview, at, url }];
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, mostComments);
}

function toPreview(body: string): string {
  const line = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > longestPreview ? `${line.slice(0, longestPreview - 1).trimEnd()}…` : line;
}
