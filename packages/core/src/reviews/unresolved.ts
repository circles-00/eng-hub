import type { ForgeComment, ForgeCommit, ForgeThread } from '../ports/forge';
import type { StoredChange } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';

/** The newest comment of a thread that nobody has answered yet. */
export interface UnresolvedComment extends ForgeComment {
  threadId: string;
}

interface Discussion {
  threads: readonly ForgeThread[];
  /** When the newest commit that can answer a comment was written. Null when there is none. */
  answeredAt: string | null;
  /** By thread: when the newest comment was written that the user has dealt with. */
  handled: Readonly<Record<string, string>> | undefined;
}

/**
 * The comments on the user's own change that still wait for something, newest first. A thread waits
 * for as long as the last word of somebody else in it does, so it counts once.
 */
export function findUnresolved({ threads, answeredAt, handled }: Discussion): UnresolvedComment[] {
  return waitingComments(threads)
    .filter(
      ({ at, threadId }) =>
        (answeredAt === null || at >= answeredAt) && !isHandled(at, handled?.[threadId]),
    )
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Those of threads that are open on the forge, whatever happened since. */
export function waitingComments(threads: readonly ForgeThread[]): UnresolvedComment[] {
  return threads.flatMap(({ id, resolved, comments }) => {
    const last = lastByOthers(comments);
    return resolved || !last ? [] : [{ ...last, threadId: id }];
  });
}

/** The threads that the user marked, and where nobody else wrote anything since. */
export function findHandled({
  threads,
  handled,
}: Pick<Discussion, 'threads' | 'handled'>): string[] {
  return threads.flatMap(({ id, comments }) => {
    const last = lastByOthers(comments);
    return last && isHandled(last.at, handled?.[id]) ? [id] : [];
  });
}

const isHandled = (at: string, handledAt: string | undefined) =>
  handledAt !== undefined && at <= handledAt;

const lastByOthers = (comments: readonly ForgeComment[]) =>
  comments
    .filter(({ mine, body }) => !mine && wordsOf(body) !== '')
    .reduce<ForgeComment | undefined>(
      (last, each) => (last && last.at > each.at ? last : each),
      undefined,
    );

/** Without what a forge doesn't show, on one line. */
export const wordsOf = (body: string) =>
  body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * When the newest commit was written that can answer a comment. The author's date is used, because a
 * rebase gives old commits a new commit date and answers nothing.
 */
export function lastAnswerIn(commits: readonly ForgeCommit[]): string | null {
  return commits
    .filter((commit) => !isUpkeep(commit))
    .reduce<string | null>(
      (last, { authoredAt }) => (last && last > authoredAt ? last : authoredAt),
      null,
    );
}

const mergeSubject = /^Merge (branch|branches|remote-tracking branch|pull request|commit|tag) /;
/** Such as `fix: resolve merge conflicts with main`. `Fix conflict dialog` is about something else. */
const conflictSubject =
  /^(\w+(\([^)]*\))?!?: *)?(resolv|fix|solv|address)(e|es|ed|ing)? (the |all |some )?(merge )?conflicts?( (with|in|from|after|between|against|on) .*|:.*|\.)?$/i;

/** It brings the target in, or only solves the conflicts of that. */
const isUpkeep = ({ isMerge, subject }: ForgeCommit) =>
  isMerge || mergeSubject.test(subject) || conflictSubject.test(subject.trim());

/** What is known of the comments on a change. Null until they were read. */
interface Feedback {
  readAt: string;
  updatedAt: string | null;
  threads: readonly ForgeThread[];
  answeredAt: string | null;
}

export function readFeedback({ details }: WorkspaceContext, change: StoredChange): Feedback | null {
  const opened = details.find(change.id);
  const { feedback } = change;
  if (
    opened?.answeredAt !== undefined &&
    (!feedback?.threads || opened.readAt >= feedback.readAt)
  ) {
    const { readAt, detail, threads, answeredAt } = opened;
    return { readAt, updatedAt: detail.updatedAt, threads, answeredAt };
  }
  if (!feedback?.threads) return null;
  return { ...feedback, threads: feedback.threads, answeredAt: feedback.answeredAt ?? null };
}

/** The comments on the user's own change that wait for something. Null until they were read. */
export function readUnresolved(
  workspace: WorkspaceContext,
  change: StoredChange,
): UnresolvedComment[] | null {
  const feedback = change.listed.mine ? readFeedback(workspace, change) : null;
  return feedback && findUnresolved({ ...feedback, handled: change.handled });
}
