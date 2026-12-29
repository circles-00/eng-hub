import type { IBuffer } from '@xterm/xterm';

export interface Found {
  /** Where it begins, and over how many columns it goes, also across lines. */
  column: number;
  row: number;
  length: number;
}

interface Line {
  text: string;
  /** For each part of `text`, the cell that has it, counted from the start of the line. */
  cells: number[];
  row: number;
}

/** What a program wrote in one line is one here too, however many rows it takes. */
function* linesOf(buffer: IBuffer, columns: number): Generator<Line> {
  let line: Line | undefined;
  for (let row = 0; row < buffer.length; row += 1) {
    const drawn = buffer.getLine(row);
    if (!drawn) continue;
    if (!drawn.isWrapped || !line) {
      if (line) yield line;
      line = { text: '', cells: [], row };
    }
    const before = (row - line.row) * columns;
    for (let column = 0; column < columns; column += 1) {
      const cell = drawn.getCell(column);
      // The second half of a wide character has no width.
      if (!cell || cell.getWidth() === 0) continue;
      const text = cell.getChars() || ' ';
      line.text += text;
      for (let unit = 0; unit < text.length; unit += 1) line.cells.push(before + column);
    }
  }
  if (line) yield line;
}

/** All that is there, also what was scrolled away. */
export function textOf(buffer: IBuffer, columns: number): string {
  const lines = [...linesOf(buffer, columns)].map(({ text }) => text.trimEnd());
  return lines.join('\n').replace(/^\n+/, '').trimEnd();
}

export function findIn(buffer: IBuffer, columns: number, wanted: string): Found[] {
  if (wanted === '') return [];
  const pattern = new RegExp(wanted.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  return [...linesOf(buffer, columns)].flatMap(({ text, cells, row }) =>
    [...text.matchAll(pattern)].map(({ index, 0: match }) => {
      const first = cells[index] ?? 0;
      const last = cells[index + match.length - 1] ?? first;
      return {
        column: first % columns,
        row: row + Math.floor(first / columns),
        length: last - first + 1,
      };
    }),
  );
}
