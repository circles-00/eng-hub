import { type DiffLine, type Hunk, isOn, type Side } from './model';

/** The line with this number on this side, when the diff shows it. */
export function findLine(hunks: Hunk[], side: Side, number: number): DiffLine | undefined {
  const [start, count] =
    side === 'old' ? (['oldStart', 'oldCount'] as const) : (['newStart', 'newCount'] as const);
  return hunks
    .find((hunk) => number >= hunk[start] && number < hunk[start] + hunk[count])
    ?.lines.find((line) => line[side] === number && isOn(line, side));
}

/**
 * The number an unchanged line has on the other side, also between hunks. Undefined when the line
 * exists on this side only.
 */
export function numberOnOtherSide(hunks: Hunk[], side: Side, number: number): number | undefined {
  const other = side === 'old' ? 'new' : 'old';
  let shift = 0;
  for (const { lines } of hunks) {
    const first = lines[0];
    const last = lines.at(-1);
    if (!first || !last) continue;
    if (number < first[side]) break;
    const line = lines.find((candidate) => candidate[side] === number && isOn(candidate, side));
    if (line) return line.kind === 'same' ? line[other] : undefined;
    shift = after(last, other) - after(last, side);
  }
  return number + shift;
}

function after(line: DiffLine, side: Side): number {
  return isOn(line, side) ? line[side] + 1 : line[side];
}

export interface Row {
  left: DiffLine | undefined;
  right: DiffLine | undefined;
}

/** Puts removed lines beside the added lines that replaced them. */
export function sideBySide(lines: DiffLine[]): Row[] {
  const rows: Row[] = [];
  let removed: DiffLine[] = [];
  let added: DiffLine[] = [];
  const finishBlock = () => {
    const height = Math.max(removed.length, added.length);
    for (let index = 0; index < height; index += 1) {
      rows.push({ left: removed[index], right: added[index] });
    }
    removed = [];
    added = [];
  };
  for (const line of lines) {
    if (line.kind === 'removed') {
      if (added.length > 0) finishBlock();
      removed.push(line);
    } else if (line.kind === 'added') {
      added.push(line);
    } else {
      finishBlock();
      rows.push({ left: line, right: line });
    }
  }
  finishBlock();
  return rows;
}
