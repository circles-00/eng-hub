import type { ChangedFile, Place, Remark, Thread } from '@eng/contracts';
import {
  type DiffLine,
  findLine,
  type Hunk,
  numberOnOtherSide,
  type Side,
  sideBySide,
} from '@eng/diff';

// The change as one long list of rows, of which only those on the screen are drawn.

/** Something to read or write beside the code. */
export type Note =
  | { kind: 'thread'; id: string; place: Place; outdated: boolean; thread: Thread }
  | { kind: 'remark'; id: string; place: Place; outdated: boolean; remark: Remark }
  /** A comment that is being written. */
  | { kind: 'typed'; id: string; place: Place; outdated: false; begunOn: Place | undefined };

export interface FileLines {
  file: ChangedFile;
  /** Undefined until they are loaded. Empty when the file has no lines to show. */
  hunks: Hunk[] | undefined;
  /** Numbers of added lines that are new since the last look. */
  newLines: ReadonlySet<number>;
  /** Unchanged lines around the hunks that the user asked for, by their new number. */
  context: ReadonlyMap<number, DiffLine>;
  /** How many lines the new file has, once that is known. */
  total: number | undefined;
  collapsed: boolean;
}

interface CodeRow {
  key: string;
  path: string;
  /** The position of its hunk. Undefined for context lines, which can't be commented on. */
  hunk: number | undefined;
  isNew: boolean;
}

export type Row =
  | { type: 'overview'; key: string; path: undefined }
  /** Begins files that belong together. */
  | { type: 'group'; key: string; path: undefined; group: string }
  | { type: 'file'; key: string; path: string; file: ChangedFile; collapsed: boolean }
  | { type: 'message'; key: string; path: string; file: ChangedFile; isLoading: boolean }
  | { type: 'gap'; key: string; path: string; start: number; end: number | undefined }
  | (CodeRow & { type: 'line'; line: DiffLine; counterpart: DiffLine | undefined })
  | (CodeRow & { type: 'pair'; left: DiffLine | undefined; right: DiffLine | undefined })
  | { type: 'note'; key: string; path: string; note: Note }
  | { type: 'end'; key: string; path: string; file: ChangedFile };

interface Options {
  split: boolean;
  notes: readonly Note[];
}

export function rowsOf(
  { file, hunks, newLines, context, total, collapsed }: FileLines,
  { split, notes }: Options,
): Row[] {
  const { path } = file;
  const rows: Row[] = [{ type: 'file', key: `file:${path}`, path, file, collapsed }];
  if (collapsed) return rows;

  const { placed, unplaced } = placeNotes(notes, hunks ?? []);
  const addNotes = (list: readonly Note[] = []) => {
    for (const note of list) rows.push({ type: 'note', key: `note:${note.id}`, path, note });
  };
  addNotes(unplaced);
  if (!hunks || hunks.length === 0) {
    rows.push({ type: 'message', key: `message:${path}`, path, file, isLoading: !hunks });
    return rows;
  }

  function addLines(lines: DiffLine[], hunk: number | undefined) {
    const isNew = (line: DiffLine | undefined) => line?.kind === 'added' && newLines.has(line.new);
    const pairs = sideBySide(lines);
    if (split) {
      for (const { left, right } of pairs) {
        const key = `line:${path}:${left?.old ?? ''}:${right?.new ?? ''}`;
        rows.push({ type: 'pair', key, path, hunk, left, right, isNew: isNew(right) });
        if (left) addNotes(placed.get(`old:${left.old}`));
        if (right) addNotes(placed.get(`new:${right.new}`));
      }
      return;
    }
    const counterparts = new Map<DiffLine, DiffLine>();
    for (const { left, right } of pairs) {
      if (!left || !right || left === right) continue;
      counterparts.set(left, right);
      counterparts.set(right, left);
    }
    for (const line of lines) {
      const side = line.kind === 'removed' ? 'old' : 'new';
      const key = `line:${path}:${side}:${line[side]}`;
      const counterpart = counterparts.get(line);
      rows.push({ type: 'line', key, path, hunk, line, counterpart, isNew: isNew(line) });
      if (line.kind !== 'added') addNotes(placed.get(`old:${line.old}`));
      if (line.kind !== 'removed') addNotes(placed.get(`new:${line.new}`));
    }
  }

  /** The unchanged lines from `start` to `end`: those that are loaded, and the gaps between. */
  function addContext(start: number, end: number | undefined) {
    let shown: DiffLine[] = [];
    let at = start;
    const last = end ?? Math.max(start - 1, ...context.keys());
    while (at <= last) {
      const line = context.get(at);
      if (line) {
        shown.push(line);
        at += 1;
        continue;
      }
      addLines(shown, undefined);
      shown = [];
      const from = at;
      while (at <= last && !context.has(at)) at += 1;
      rows.push({ type: 'gap', key: `gap:${path}:${from}`, path, start: from, end: at - 1 });
    }
    addLines(shown, undefined);
    if (end === undefined) {
      rows.push({ type: 'gap', key: `gap:${path}:${at}`, path, start: at, end: undefined });
    }
  }

  let next = 1;
  for (const [index, hunk] of hunks.entries()) {
    addContext(next, firstNew(hunk) - 1);
    addLines(hunk.lines, index);
    next = firstNew(hunk) + hunk.newCount;
  }
  if (!reachesEnd(hunks)) addContext(next, total);
  return rows;
}

const firstNew = (hunk: Hunk) => (hunk.newCount === 0 ? hunk.newStart + 1 : hunk.newStart);

/** Git shows three unchanged lines after a change, unless the file is over before that. */
function reachesEnd(hunks: readonly Hunk[]): boolean {
  const lines = hunks.at(-1)?.lines ?? [];
  const after = lines.length - 1 - lines.findLastIndex(({ kind }) => kind !== 'same');
  return after < 3 || lines.at(-1)?.endsWithoutNewline === true;
}

/** Under the last line they are about. The others go to the top of the file. */
function placeNotes(notes: readonly Note[], hunks: Hunk[]) {
  const placed = new Map<string, Note[]>();
  const unplaced: Note[] = [];
  for (const note of notes) {
    const { place, outdated } = note;
    if (place.kind !== 'lines' || outdated || !findLine(hunks, place.side, place.end)) {
      unplaced.push(note);
      continue;
    }
    const key = `${place.side}:${place.end}`;
    placed.set(key, [...(placed.get(key) ?? []), note]);
  }
  return { placed, unplaced };
}

/** Lines that came from the hub as text, numbered on both sides. */
export function contextLines(hunks: Hunk[], start: number, texts: readonly string[]): DiffLine[] {
  const old = numberOnOtherSide(hunks, 'new', start) ?? start;
  return texts.map((text, index) => ({ kind: 'same', old: old + index, new: start + index, text }));
}

/** The number of the row's line on this side, if it has one. */
export function lineNumber(row: Row, side: Side): number | undefined {
  if (row.type === 'line') {
    const missing = side === 'old' ? 'added' : 'removed';
    return row.line.kind === missing ? undefined : row.line[side];
  }
  if (row.type !== 'pair') return undefined;
  return side === 'old' ? row.left?.old : row.right?.new;
}

export function isChanged(row: Row | undefined): boolean {
  if (row?.type === 'line') return row.line.kind !== 'same';
  return row?.type === 'pair' && (row.left?.kind !== 'same' || row.right?.kind !== 'same');
}

/** Where each run of changed lines starts. */
export function changeStarts(rows: readonly Row[]): number[] {
  return rows.flatMap((row, index) => (isChanged(row) && !isChanged(rows[index - 1]) ? index : []));
}
