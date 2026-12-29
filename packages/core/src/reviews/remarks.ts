import type { Place, Remark, Severity } from '@eng/contracts';
import { type Anchor, createAnchor, type Hunk, moveAnchor, parseHunks } from '@eng/diff';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { ForgeFile } from '../ports/forge';
import type { StoredRemark } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { findChange, latestSubmission } from './change-state';
import { findDiff } from './versions';

export function toRemark({
  changeId: _,
  commit: __,
  anchor: ___,
  fix = null,
  ...remark
}: StoredRemark): Remark {
  return { ...remark, fix };
}

/** The newest diff the hub has of a change. */
function currentFiles(workspace: WorkspaceContext, changeId: string) {
  const commit = workspace.details.find(changeId)?.detail.headCommit;
  const diff = commit && findDiff(workspace, changeId, commit);
  return diff ? { commit: diff.commit, files: diff.files } : undefined;
}

type Placing = { ok: true; anchor: Anchor | null } | { ok: false };

function placeIn(files: ForgeFile[], place: Place): Placing {
  if (place.kind === 'change') return { ok: true, anchor: null };
  const file = files.find(({ path }) => path === place.path);
  if (!file) return { ok: false };
  if (place.kind === 'file') return { ok: true, anchor: null };
  const anchor = createAnchor(hunksOf(file), place.side, place.start, place.end);
  return anchor ? { ok: true, anchor } : { ok: false };
}

function hunksOf({ patch }: ForgeFile): Hunk[] {
  return parseHunks(patch ?? '');
}

export function addRemark(
  workspace: WorkspaceContext,
  clock: Clock,
  changeId: string,
  { commit, place, text }: { commit: string; place: Place; text: string },
): Result<Remark> {
  const change = findChange(workspace, changeId);
  if (!change.ok) return change;
  const current = currentFiles(workspace, changeId);
  if (current?.commit !== commit) return codeChanged();
  const placed = placeIn(current.files, place);
  if (!placed.ok) return notInDiff();
  const remark = newRemark(clock, {
    changeId,
    commit,
    author: 'user',
    place,
    anchor: placed.anchor,
    text,
    decision: 'accepted',
  });
  workspace.remarks.save(remark);
  return done(toRemark(remark));
}

function newRemark(
  clock: Clock,
  values: Pick<
    StoredRemark,
    'changeId' | 'commit' | 'author' | 'place' | 'anchor' | 'text' | 'decision'
  > &
    Partial<StoredRemark>,
): StoredRemark {
  return {
    id: newId(),
    outdated: false,
    severity: null,
    originalText: null,
    explanation: null,
    evidence: null,
    suggestion: null,
    possibleDuplicateOf: null,
    posted: null,
    mayBePosted: false,
    createdAt: clock.now().toISOString(),
    ...values,
  };
}

export interface NewFinding {
  place: Place;
  severity: Severity;
  text: string;
  explanation: string | null;
  evidence: string | null;
  suggestion: string | null;
  possibleDuplicateOf: string | null;
}

/**
 * Saves the findings of an AI review of a commit. One that can't be put on its lines goes on the
 * file, or on the whole change. One that the user dismissed, or that is there already, is not saved
 * again. One whose fix the user accepted opens again. When it is not certain that it is the same
 * one, it counts as new.
 */
export function addFindings(
  workspace: WorkspaceContext,
  clock: Clock,
  changeId: string,
  commit: string,
  findings: NewFinding[],
): Result<{ added: Remark[]; dismissed: number; known: number }> {
  const change = findChange(workspace, changeId);
  if (!change.ok) return change;
  const diff = findDiff(workspace, changeId, commit);
  if (!diff) return codeChanged();
  const findingsBefore = workspace.remarks
    .listFor(changeId)
    .filter(({ author }) => author === 'ai');
  const earlier = findingsBefore.flatMap((remark) => {
    // On code that changed since, it is a new finding.
    const place = remark.commit === commit ? remark.place : movedTo(remark, diff.files)?.place;
    return place ? [{ ...remark, place }] : [];
  });
  const fixed = findingsBefore.filter(({ decision }) => decision === 'fixed');
  const added: StoredRemark[] = [];
  const foundAgain = new Map<string, StoredRemark>();
  let dismissed = 0;
  let known = 0;
  for (const finding of findings) {
    const { place, anchor } = placeSomewhere(diff.files, finding.place);
    const found = { place, text: finding.text };
    const same = [...earlier, ...added, ...foundAgain.values()].filter(
      (remark) => remark.decision !== 'fixed' && isSameFinding(remark, found),
    );
    const wasFixed = fixed.findLast(
      (remark) => !foundAgain.has(remark.id) && isSameAsFixed(remark, found, diff.files),
    );
    if (same.some(({ decision }) => decision === 'dismissed')) dismissed += 1;
    else if (same.length > 0) known += 1;
    else if (wasFixed) {
      known += 1;
      const { text: _, ...details } = finding;
      foundAgain.set(wasFixed.id, {
        ...{ ...wasFixed, ...details, commit, place, anchor, outdated: false },
        decision: 'undecided',
        fix: wasFixed.fix ? { ...wasFixed.fix, state: 'found_again' } : null,
      });
    } else {
      const values = { ...finding, changeId, commit, place, anchor };
      added.push(newRemark(clock, { ...values, author: 'ai', decision: 'undecided' }));
    }
  }
  workspace.atomically(() => {
    for (const remark of [...added, ...foundAgain.values()]) workspace.remarks.save(remark);
    // The review may have taken a while, with new commits in between.
    const current = currentFiles(workspace, changeId);
    if (current) moveRemarks(workspace, changeId, current.commit, current.files);
  });
  return done({
    added: added.map(({ id }) => toRemark(workspace.remarks.find(id) ?? never())),
    dismissed,
    known,
  });
}

function never(): never {
  throw new Error('A remark that was just saved is gone');
}

function placeSomewhere(
  files: ForgeFile[],
  wanted: Place,
): { place: Place; anchor: Anchor | null } {
  const placed = placeIn(files, wanted);
  if (placed.ok) return { place: wanted, anchor: placed.anchor };
  const isKnown = wanted.kind !== 'change' && files.some(({ path }) => path === wanted.path);
  return {
    place: isKnown ? { kind: 'file', path: wanted.path } : { kind: 'change' },
    anchor: null,
  };
}

/** Whether it says the same, before the user edited it, about the same code. */
function isSameFinding(
  { place, text, originalText }: StoredRemark,
  other: { place: Place; text: string },
): boolean {
  return overlaps(place, other.place) && wordsOf(originalText ?? text) === wordsOf(other.text);
}

const wordsOf = (sentence: string) => sentence.trim().replaceAll(/\s+/g, ' ').replace(/\.$/, '');

/** A fix changes the lines, so the same words about the same file are enough. */
function isSameAsFixed(
  { place, text, originalText }: StoredRemark,
  other: { place: Place; text: string },
  files: ForgeFile[],
): boolean {
  if (wordsOf(originalText ?? text) !== wordsOf(other.text)) return false;
  if (place.kind === 'change' || other.place.kind === 'change') {
    return place.kind === other.place.kind;
  }
  const { path } = other.place;
  const oldPath = files.find((file) => file.path === path)?.oldPath;
  return place.path === path || place.path === oldPath;
}

function overlaps(a: Place, b: Place): boolean {
  if (a.kind === 'change' || b.kind === 'change') return a.kind === b.kind;
  if (a.path !== b.path) return false;
  if (a.kind === 'file' || b.kind === 'file') return a.kind === b.kind;
  return a.side === b.side && a.start <= b.end && b.start <= a.end;
}

export function changeRemark(
  workspace: WorkspaceContext,
  changeId: string,
  id: string,
  change: {
    text?: string | undefined;
    place?: Place | undefined;
    decision?: Exclude<Remark['decision'], 'fixed'> | undefined;
    fix?: 'accepted' | 'rejected' | undefined;
  },
): Result<Remark> {
  const found = findUnsent(workspace, changeId, id);
  if (!found.ok) return found;
  let remark = found.value;
  const { text, place, decision, fix } = change;
  if (decision !== undefined) {
    if (remark.author === 'user') {
      return refused('invalid', 'Only findings are accepted or dismissed.');
    }
    remark = { ...remark, decision };
    // Taking back that it is closed also takes back why.
    if (remark.fix?.state === 'accepted') {
      remark = { ...remark, fix: { ...remark.fix, state: 'to_check' } };
    }
  }
  if (fix !== undefined) {
    if (remark.fix?.state !== 'to_check') {
      return refused('conflict', 'Nobody says any more that this is fixed. Look at it again.');
    }
    remark = { ...remark, fix: { ...remark.fix, state: fix } };
    if (fix === 'accepted') remark = { ...remark, decision: 'fixed' };
  }
  if (text !== undefined && text !== remark.text) {
    const original = remark.author === 'ai' ? (remark.originalText ?? remark.text) : null;
    remark = { ...remark, text, originalText: original === text ? null : original };
  }
  if (place !== undefined) {
    const current = currentFiles(workspace, changeId);
    if (!current) return codeChanged();
    const placed = placeIn(current.files, place);
    if (!placed.ok) return notInDiff();
    const { commit } = current;
    remark = { ...remark, place, commit, anchor: placed.anchor, outdated: false };
  }
  workspace.remarks.save(remark);
  return done(toRemark(remark));
}

export function removeRemark(
  workspace: WorkspaceContext,
  changeId: string,
  id: string,
): Result<{ done: true }> {
  const found = findUnsent(workspace, changeId, id);
  if (!found.ok) return found;
  if (found.value.author === 'ai') {
    return refused('invalid', 'Dismiss a finding instead, so that it does not come back.');
  }
  workspace.remarks.remove(id);
  return done({ done: true });
}

export function findUnsent(
  workspace: WorkspaceContext,
  changeId: string,
  id: string,
): Result<StoredRemark> {
  const remark = workspace.remarks.find(id);
  if (remark?.changeId !== changeId) {
    return refused('not_found', 'This comment does not exist on this change.');
  }
  if (remark.posted) return refused('conflict', 'This comment is already posted.');
  const submission = latestSubmission(workspace, changeId);
  if (submission?.unfinished && submission.comments.some(({ remarkId }) => remarkId === id)) {
    return refused('conflict', 'This comment is being posted. Finish or stop that first.');
  }
  return done(remark);
}

/** Puts everything not posted yet on the lines of a newer diff, or marks it outdated. */
export function moveRemarks(
  { remarks }: WorkspaceContext,
  changeId: string,
  commit: string,
  files: ForgeFile[],
): void {
  for (const remark of remarks.listFor(changeId)) {
    if (remark.posted || remark.commit === commit) continue;
    const moved = movedTo(remark, files);
    if (moved) remarks.save({ ...remark, ...moved, commit, outdated: false });
    else if (!remark.outdated) remarks.save({ ...remark, outdated: true });
  }
}

function movedTo(
  { place, anchor }: StoredRemark,
  files: ForgeFile[],
): Pick<StoredRemark, 'place' | 'anchor'> | undefined {
  if (place.kind === 'change') return { place, anchor };
  const file =
    files.find(({ path }) => path === place.path) ??
    files.find(({ oldPath }) => oldPath === place.path);
  if (!file) return undefined;
  if (place.kind === 'file' || !anchor) return { place: { kind: 'file', path: file.path }, anchor };
  const moved = moveAnchor(anchor, hunksOf(file));
  if (!moved) return undefined;
  const { side, start, end } = moved;
  return { place: { kind: 'lines', path: file.path, side, start, end }, anchor: moved };
}

function codeChanged() {
  return refused('conflict', 'The code changed. Reload the change to see the new version.');
}

function notInDiff() {
  return refused('invalid', 'These lines are not part of the diff.');
}
