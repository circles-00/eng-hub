import type { ChangedFile, OpenChange } from '@eng/contracts';
import { addedSince, parseHunks } from '@eng/diff';
import type { Clock } from '../ports/clock';
import type {
  ChangeRef,
  Forge,
  ForgeChangeDetail,
  ForgeDiff,
  ForgeFile,
  ForgeResult,
  ForgeThread,
  OpenForge,
} from '../ports/forge';
import type { StoredChange, StoredDetail, StoredDiff } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { fromForge, openAccount } from './account';
import {
  findChange,
  findProjectForChange,
  keepConflicts,
  latestAiReview,
  latestSubmission,
  toAiReview,
  toChange,
} from './change-state';
import { readAnsweredAt } from './feedback';
import { moveRemarks, toRemark } from './remarks';
import { findHandled, readUnresolved } from './unresolved';
import { diffId, findDiff, findLookedDiff, fingerprintOf, forgetOldDiffs } from './versions';

const mostReadings = 3;
const patchesPerAnswer = 256 * 1024;
const mostLines = 2_000;

interface Services {
  openForge: OpenForge;
  clock: Clock;
}

/** Reads the newest state from the forge, or explains why it shows an older one. */
export async function openChange(
  workspace: WorkspaceContext,
  services: Services,
  id: string,
  { saved }: { saved: boolean },
): Promise<Result<OpenChange>> {
  const change = findChange(workspace, id);
  if (!change.ok) return change;
  const before = workspace.details.find(id);
  if (saved && before && findDiff(workspace, id, before.detail.headCommit)) {
    return done(show(workspace, change.value, before, null));
  }

  const read = await readFromForge(workspace, services, change.value);
  // The user may have hidden or reviewed it while the forge was answering.
  const now = findChange(workspace, id);
  if (!now.ok) return now;
  if (read.ok) return done(show(workspace, now.value, read.value, null));
  if (!before || !findDiff(workspace, id, before.detail.headCommit)) return read;
  return done(show(workspace, now.value, before, read.problem.message));
}

async function readFromForge(
  workspace: WorkspaceContext,
  { openForge, clock }: Services,
  change: StoredChange,
): Promise<Result<StoredDetail>> {
  const { id } = change;
  const account = openAccount(workspace, openForge, change.connectionId);
  if (!account.ok) return account;
  const [current, threads] = await Promise.all([
    readCurrent(account.value, change.listed, (commit) => findDiff(workspace, id, commit)),
    account.value.readThreads(change.listed),
  ]);
  if (!current.ok) return fromForge(current.problem);
  if (!threads.ok) return fromForge(threads.problem);

  const { detail, diff } = current.value;
  const commit = detail.headCommit;
  const answered = detail.mine
    ? await readAnsweredAt(account.value, change.listed, threads.value)
    : undefined;
  const stored: StoredDetail = {
    id,
    changeId: id,
    detail,
    threads: threads.value,
    // Without them, a comment is rather shown once too often.
    ...(answered && {
      answeredAt: answered.ok
        ? answered.value
        : (workspace.details.find(id)?.answeredAt ?? change.feedback?.answeredAt ?? null),
    }),
    readAt: clock.now().toISOString(),
  };
  const latest = findChange(workspace, id);
  if (!latest.ok) return latest;
  workspace.atomically(() => {
    workspace.details.save(stored);
    const { description: _, open: __, baseCommit: ___, startCommit: ____, ...listed } = detail;
    // The lists know better when a review was requested, and which groups were asked.
    const request = listed.request && (latest.value.listed.request ?? listed.request);
    workspace.changes.save({
      ...latest.value,
      listed: keepConflicts({ ...listed, request }, latest.value.listed),
    });
    if (!findDiff(workspace, id, commit)) {
      workspace.diffs.save({ ...diff, id: diffId(id, commit), changeId: id, commit });
      forgetOldDiffs(workspace, id, [commit, latest.value.looked?.commit]);
    }
    moveRemarks(workspace, id, commit, diff.files);
  });
  return done(stored);
}

/** The change with the diff of its head commit, even while someone is pushing. */
async function readCurrent(
  forge: Forge,
  ref: ChangeRef,
  findSaved: (commit: string) => StoredDiff | undefined,
): Promise<ForgeResult<{ detail: ForgeChangeDetail; diff: ForgeDiff }>> {
  let detail = await forge.readChange(ref);
  for (let reading = 0; reading < mostReadings && detail.ok; reading += 1) {
    const { headCommit } = detail.value;
    const saved = findSaved(headCommit);
    if (saved) return { ok: true, value: { detail: detail.value, diff: saved } };
    const diff = await forge.readDiff(ref);
    if (!diff.ok) return diff;
    detail = await forge.readChange(ref);
    if (detail.ok && detail.value.headCommit === headCommit) {
      return { ok: true, value: { detail: detail.value, diff: diff.value } };
    }
  }
  if (!detail.ok) return detail;
  const message = 'The code keeps changing. Try again in a moment.';
  return { ok: false, problem: { kind: 'unreachable', message } };
}

function show(
  workspace: WorkspaceContext,
  change: StoredChange,
  { detail, threads, readAt }: StoredDetail,
  problem: string | null,
): OpenChange {
  const { id, looked } = change;
  const { headCommit } = detail;
  const diff = findDiff(workspace, id, headCommit);
  if (!diff) throw new Error('A change is shown with its diff');
  const earlier = findLookedDiff(workspace, change, headCommit);
  const ai = latestAiReview(workspace, id);
  return {
    change: toChange(workspace, change),
    projectId: findProjectForChange(workspace, change)?.id ?? null,
    description: detail.description,
    open: detail.open,
    headCommit,
    files: showFiles(workspace, diff, earlier),
    complete: diff.complete,
    threads,
    ...waitingThreads(workspace, change, threads),
    remarks: workspace.remarks.listFor(id).map(toRemark),
    aiReview: ai ? toAiReview(ai) : null,
    followUps: workspace.followUps.listFor(id),
    submission: latestSubmission(workspace, id) ?? null,
    newCommits:
      looked && looked.commit !== headCommit
        ? {
            lookedCommit: looked.commit,
            lookedAt: looked.at,
            gone: (earlier?.files ?? [])
              .filter((file) => !diff.files.some((now) => isSameFile(file, now)))
              .map(({ path }) => path),
          }
        : null,
    problem,
    readAt,
  };
}

function showFiles(
  workspace: WorkspaceContext,
  { files, changeId, commit }: StoredDiff,
  earlier: StoredDiff | undefined,
): ChangedFile[] {
  const viewed = new Map(
    workspace.viewedFiles.listFor(changeId).map(({ id, fingerprint }) => [id, fingerprint]),
  );
  return files.map((file) => {
    const { patch: _, ...shown } = file;
    const fingerprint = fingerprintOf(file, commit);
    return {
      ...shown,
      viewed: viewed.get(viewedId(changeId, file.path)) === fingerprint,
      sinceLook: earlier ? compareWithLook(earlier, file, fingerprint) : null,
    };
  });
}

function compareWithLook(
  { files, commit }: StoredDiff,
  file: ForgeFile,
  fingerprint: string,
): ChangedFile['sinceLook'] {
  const before = files.find((other) => isSameFile(other, file));
  if (!before) return 'new';
  return fingerprintOf(before, commit) === fingerprint ? 'same' : 'changed';
}

/** A file can be renamed between two looks. */
function isSameFile(
  before: { path: string; oldPath: string },
  now: { path: string; oldPath: string },
): boolean {
  return before.path === now.path || before.oldPath === now.oldPath;
}

function viewedId(changeId: string, path: string): string {
  return `${changeId}:${path}`;
}

/** The current diff, when it is the one the browser has. */
function findShownDiff(
  workspace: WorkspaceContext,
  changeId: string,
  commit: string,
): Result<{ change: StoredChange; diff: StoredDiff }> {
  const change = findChange(workspace, changeId);
  if (!change.ok) return change;
  const diff = findDiff(workspace, changeId, commit);
  const isCurrent = workspace.details.find(changeId)?.detail.headCommit === commit;
  if (!diff || !isCurrent) {
    return refused('conflict', 'The code changed. Reload the change to see the new version.');
  }
  return done({ change: change.value, diff });
}

/** As many files as fit in one answer, starting from one. */
export function readPatches(
  workspace: WorkspaceContext,
  changeId: string,
  { commit, from }: { commit: string; from: number },
) {
  const shown = findShownDiff(workspace, changeId, commit);
  if (!shown.ok) return shown;
  const { change, diff } = shown.value;
  const earlier = findLookedDiff(workspace, change, commit);
  const patches: { path: string; patch: string | null; newLines: number[] }[] = [];
  let size = 0;
  let next = from;
  for (; next < diff.files.length && (size < patchesPerAnswer || next === from); next += 1) {
    const file = diff.files[next];
    if (!file) break;
    const { path, patch } = file;
    const before = earlier?.files.find((other) => isSameFile(other, file))?.patch;
    const newLines =
      earlier && patch !== null ? addedSince(parseHunks(before ?? ''), parseHunks(patch)) : [];
    patches.push({ path, patch, newLines });
    size += patch?.length ?? 0;
  }
  return done({ patches, next: next < diff.files.length ? next : null });
}

export async function readLines(
  workspace: WorkspaceContext,
  openForge: OpenForge,
  changeId: string,
  wanted: { commit: string; path: string; start: number; end: number },
): Promise<Result<{ lines: string[]; total: number }>> {
  const { commit, path, start, end } = wanted;
  const shown = findShownDiff(workspace, changeId, commit);
  if (!shown.ok) return shown;
  const { change, diff } = shown.value;
  // Only files of this change, so that a path can't lead anywhere else on the forge.
  if (!diff.files.some((file) => file.path === path && file.status !== 'removed')) {
    return refused('not_found', 'This file is not part of the change.');
  }
  if (start < 1 || end < start || end - start >= mostLines) {
    return refused('invalid', `Ask for 1 to ${mostLines} lines.`);
  }
  const account = openAccount(workspace, openForge, change.connectionId);
  if (!account.ok) return account;
  const text = await account.value.readFile(change.listed.repository, path, commit);
  if (!text.ok) return fromForge(text.problem);
  const lines = text.value.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return done({ lines: lines.slice(start - 1, end), total: lines.length });
}

export function lookedAtChange(
  workspace: WorkspaceContext,
  clock: Clock,
  changeId: string,
  commit: string,
): Result<{ done: true }> {
  const shown = findShownDiff(workspace, changeId, commit);
  if (!shown.ok) return shown;
  workspace.atomically(() => {
    const looked = { commit, at: clock.now().toISOString() };
    workspace.changes.save({ ...shown.value.change, looked });
    forgetOldDiffs(workspace, changeId, [commit]);
  });
  return done({ done: true });
}

export function markViewed(
  workspace: WorkspaceContext,
  changeId: string,
  { commit, path, viewed }: { commit: string; path: string; viewed: boolean },
): Result<{ done: true }> {
  const shown = findShownDiff(workspace, changeId, commit);
  if (!shown.ok) return shown;
  const file = shown.value.diff.files.find((candidate) => candidate.path === path);
  if (!file) return refused('not_found', 'This file is not part of the change.');
  const id = viewedId(changeId, path);
  if (viewed)
    workspace.viewedFiles.save({ id, changeId, fingerprint: fingerprintOf(file, commit) });
  else workspace.viewedFiles.remove(id);
  return done({ done: true });
}

/** Private to the hub. A newer comment in the thread opens it again. */
export function markHandled(
  workspace: WorkspaceContext,
  changeId: string,
  { threadId, commentId }: { threadId: string; commentId: string | null },
): Result<ReturnType<typeof waitingThreads>> {
  const change = findChange(workspace, changeId);
  if (!change.ok) return change;
  const threads = workspace.details.find(changeId)?.threads ?? [];
  const { [threadId]: _, ...handled } = change.value.handled ?? {};
  if (commentId !== null) {
    const comment = threads
      .find(({ id }) => id === threadId)
      ?.comments.find(({ id }) => id === commentId);
    if (!comment) return refused('not_found', 'This comment is not there any more.');
    handled[threadId] = comment.at;
  }
  const saved = { ...change.value, handled };
  workspace.changes.save(saved);
  return done(waitingThreads(workspace, saved, threads));
}

const waitingThreads = (
  workspace: WorkspaceContext,
  change: StoredChange,
  threads: readonly ForgeThread[],
) => ({
  unresolved: (readUnresolved(workspace, change) ?? []).map(({ threadId }) => threadId),
  handled: findHandled({ threads, handled: change.handled }),
});
