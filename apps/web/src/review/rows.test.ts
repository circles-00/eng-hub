import { expect, test } from 'bun:test';
import type { ChangedFile, Place } from '@eng/contracts';
import { parseHunks } from '@eng/diff';
import {
  changeStarts,
  contextLines,
  type FileLines,
  lineNumber,
  type Note,
  type Row,
  rowsOf,
} from './rows';

const patch = [
  '@@ -11,6 +11,7 @@',
  ' eleven',
  ' twelve',
  '-thirteen',
  '+thirteen!',
  '+new',
  ' fourteen',
  ' fifteen',
  ' sixteen',
  '@@ -30,2 +31,1 @@',
  '-thirty',
  ' last',
].join('\n');

const file = { path: 'a.ts', oldPath: 'a.ts', status: 'modified' } as ChangedFile;

function build(values: Partial<FileLines> = {}, notes: Note[] = [], split = false): Row[] {
  const lines = {
    file,
    hunks: parseHunks(patch),
    newLines: new Set<number>(),
    context: new Map(),
    total: undefined,
    collapsed: false,
    ...values,
  };
  return rowsOf(lines, { split, notes });
}

function draw(row: Row): string {
  switch (row.type) {
    case 'line':
      return { same: ' ', added: '+', removed: '-' }[row.line.kind] + row.line.text;
    case 'pair':
      return `${row.left?.text ?? ''} | ${row.right?.text ?? ''}`;
    case 'gap':
      return `${row.start}..${row.end ?? ''}`;
    case 'note':
      return `# ${row.note.id}`;
    default:
      return row.type;
  }
}

const typed = (id: string, place: Place): Note => ({
  kind: 'typed',
  id,
  place,
  outdated: false,
  begunOn: undefined,
});
const lines = (side: 'old' | 'new', end: number): Place => ({
  kind: 'lines',
  path: 'a.ts',
  side,
  start: end,
  end,
});

test('hunks are shown with the gaps between them', () => {
  expect(build().map(draw)).toEqual([
    'file',
    '1..10',
    ' eleven',
    ' twelve',
    '-thirteen',
    '+thirteen!',
    '+new',
    ' fourteen',
    ' fifteen',
    ' sixteen',
    '18..30',
    '-thirty',
    ' last',
  ]);
});

test('side by side puts what replaced a line next to it', () => {
  const drawn = build({}, [], true).map(draw);
  expect(drawn).toContain('thirteen | thirteen!');
  expect(drawn).toContain(' | new');
});

test('loaded lines fill a gap from either end, with both numbers', () => {
  const hunks = parseHunks(patch);
  const loaded = [...contextLines(hunks, 18, ['a', 'b']), ...contextLines(hunks, 30, ['z'])];
  const context = new Map(loaded.map((line) => [line.new, line]));
  expect(build({ hunks, context }).map(draw).slice(10, 15)).toEqual([
    ' a',
    ' b',
    '20..29',
    ' z',
    '-thirty',
  ]);
  expect(loaded[0]).toMatchObject({ old: 17, new: 18 });
});

test('a file that goes on after the last hunk can be opened further', () => {
  const longer = '@@ -1,4 +1,4 @@\n-a\n+b\n c\n d\n e';
  expect(
    build({ hunks: parseHunks(longer) })
      .map(draw)
      .at(-1),
  ).toBe('5..');
  expect(
    build({ hunks: parseHunks(longer), total: 9 })
      .map(draw)
      .at(-1),
  ).toBe('5..9');
  expect(
    build({ hunks: parseHunks(longer), total: 4 })
      .map(draw)
      .at(-1),
  ).toBe(' e');
});

test('notes stand under their last line, and the others at the top of the file', () => {
  const outdated: Note = {
    kind: 'remark',
    id: 'outdated',
    place: lines('new', 14),
    outdated: true,
    remark: {} as never,
  };
  const notes = [
    typed('new', lines('new', 14)),
    typed('old', lines('old', 13)),
    typed('gone', lines('new', 99)),
    typed('file', { kind: 'file', path: 'a.ts' }),
    outdated,
  ];
  for (const split of [false, true]) {
    const drawn = build({}, notes, split).map(draw);
    expect(drawn.slice(1, 4)).toEqual(['# gone', '# file', '# outdated']);
    expect(drawn.indexOf('# old')).toBeGreaterThan(3);
    expect(drawn[drawn.indexOf('# new') - 1]).toContain('new');
  }
});

test('a collapsed file shows only its name, and one without lines says why', () => {
  expect(build({ collapsed: true }).map(draw)).toEqual(['file']);
  expect(build({ hunks: [] }).map(draw)).toEqual(['file', 'message']);
  expect(build({ hunks: undefined })[1]).toMatchObject({ type: 'message', isLoading: true });
});

test('changes are found by where a run of them starts', () => {
  const rows = build();
  expect(changeStarts(rows).map((index) => draw(rows[index] as Row))).toEqual([
    '-thirteen',
    '-thirty',
  ]);
});

test('a line has a number only on the sides it is on', () => {
  const rows = build();
  const removed = rows[4] as Row;
  expect([lineNumber(removed, 'old'), lineNumber(removed, 'new')]).toEqual([13, undefined]);
  expect([lineNumber(rows[2] as Row, 'old'), lineNumber(rows[0] as Row, 'new')]).toEqual([
    11,
    undefined,
  ]);
});
