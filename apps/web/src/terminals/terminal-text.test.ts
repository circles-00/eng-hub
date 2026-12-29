import { expect, test } from 'bun:test';
import type { IBuffer } from '@xterm/xterm';
import { findIn, textOf } from './terminal-text';

const columns = 8;

/** Rows as they are drawn. One that starts with `\` goes on from the one before. */
function bufferOf(...rows: string[]): IBuffer {
  const lines = rows.map((row) => {
    const cells = [...row.replace(/^\\/, '')].flatMap((text) =>
      text === '写'
        ? [
            { text, width: 2 },
            { text: '', width: 0 },
          ]
        : [{ text, width: 1 }],
    );
    return {
      isWrapped: row.startsWith('\\'),
      getCell: (column: number) => {
        const cell = cells[column] ?? { text: '', width: 1 };
        return { getChars: () => cell.text, getWidth: () => cell.width };
      },
    };
  });
  return { length: rows.length, getLine: (row: number) => lines[row] } as unknown as IBuffer;
}

test('the text has the lines that the program wrote', () => {
  expect(textOf(bufferOf('', '$ long l', '\\ine', 'end  ', '', ''), columns)).toBe(
    '$ long line\nend',
  );
  expect(textOf(bufferOf(), columns)).toBe('');
});

test('something is found in any case, across rows and after wide characters', () => {
  const buffer = bufferOf('Error a.', 'see erro', '\\r', '写写 x');
  expect(findIn(buffer, columns, 'error')).toEqual([
    { column: 0, row: 0, length: 5 },
    { column: 4, row: 1, length: 5 },
  ]);
  expect(findIn(buffer, columns, 'x')).toEqual([{ column: 5, row: 3, length: 1 }]);
  expect(findIn(buffer, columns, '写 ')).toEqual([{ column: 2, row: 3, length: 3 }]);
  expect(findIn(buffer, columns, 'a.')).toEqual([{ column: 6, row: 0, length: 2 }]);
  expect(findIn(buffer, columns, '.*')).toEqual([]);
  expect(findIn(buffer, columns, '')).toEqual([]);
});
