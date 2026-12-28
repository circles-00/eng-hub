import type { Place } from '@eng/contracts';
import type { DiffLine, Side } from '@eng/diff';
import type { Row } from './rows';

/** Lines of one hunk on one side, so that they can be commented on. */
export interface Selection {
  path: string;
  hunk: number;
  side: Side;
  /** Where it began. The other end can be before it. */
  from: number;
  to: number;
}

export function placeOf({ path, side, from, to }: Selection): Place {
  return { kind: 'lines', path, side, start: Math.min(from, to), end: Math.max(from, to) };
}

export const sideOf = (line: DiffLine): Side => (line.kind === 'removed' ? 'old' : 'new');

/** The row as a selection of one line, if it can be commented on. */
export function selectRow(row: Row | undefined): Selection | undefined {
  if (row?.type !== 'line' && row?.type !== 'pair') return undefined;
  const line = row.type === 'line' ? row.line : (row.right ?? row.left);
  if (!line || row.hunk === undefined) return undefined;
  const side = sideOf(line);
  return { path: row.path, hunk: row.hunk, side, from: line[side], to: line[side] };
}

export function isSelected(selection: Selection | undefined, path: string, line: DiffLine) {
  if (selection?.path !== path) return false;
  const { side, from, to } = selection;
  if (line.kind === (side === 'old' ? 'added' : 'removed')) return false;
  return line[side] >= Math.min(from, to) && line[side] <= Math.max(from, to);
}

/** Moves the end of a selection by one line, within its hunk. */
export function extend(rows: readonly Row[], selection: Selection, step: 1 | -1): Selection {
  const { hunk, to } = selection;
  const wanted = to + step;
  const next = { ...selection, from: wanted, to: wanted };
  const exists = rows.some((row) => {
    if ((row.type !== 'line' && row.type !== 'pair') || row.hunk !== hunk) return false;
    const lines = row.type === 'line' ? [row.line] : [row.left, row.right];
    return lines.some((line) => line && isSelected(next, row.path, line));
  });
  return exists ? { ...selection, to: wanted } : selection;
}
