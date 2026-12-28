import { expect, test } from 'bun:test';
import {
  addedSince,
  createAnchor,
  type FileDiff,
  findLine,
  type Hunk,
  moveAnchor,
  numberOnOtherSide,
  parseDiff,
  parseHunks,
  sideBySide,
  wordChanges,
} from './index';

function only<Value>(values: Value[]): Value {
  const [value] = values;
  if (value === undefined || values.length !== 1) throw new Error(`Found ${values.length}`);
  return value;
}

test('reads what git writes for every kind of change', async () => {
  const files = parseDiff(await Bun.file(`${import.meta.dir}/fixtures/kinds.diff`).text());
  expect(files.map(({ hunks, ...file }) => ({ ...file, hunks: hunks.length }))).toEqual([
    file({ path: 'added.txt', status: 'added', newMode: '100644', hunks: 1 }),
    file({ path: 'empty.txt', status: 'added', newMode: '100644' }),
    file({ path: 'gone.txt', status: 'removed', oldMode: '100644', hunks: 1 }),
    file({ path: 'logo.bin', binary: true }),
    file({ path: 'new name.txt', oldPath: 'old name.txt', status: 'renamed', hunks: 1 }),
    file({ path: 'no-newline.txt', hunks: 1 }),
    file({ path: 'pure-new.txt', oldPath: 'pure-old.txt', status: 'renamed' }),
    file({ path: 'run me.sh', oldMode: '100644', newMode: '100755' }),
    file({ path: 'tricky.sql', hunks: 2 }),
    file({ path: 'ünï"code.txt', hunks: 1 }),
  ]);
});

function file(values: { path: string } & Omit<Partial<FileDiff>, 'hunks'> & { hunks?: number }) {
  return {
    oldPath: values.path,
    status: 'modified' as const,
    oldMode: undefined,
    newMode: undefined,
    binary: false,
    hunks: 0,
    ...values,
  };
}

test('a changed line that looks like a header stays a line', async () => {
  const files = parseDiff(await Bun.file(`${import.meta.dir}/fixtures/kinds.diff`).text());
  const lines = files.find(({ path }) => path === 'tricky.sql')?.hunks[0]?.lines ?? [];
  expect(lines.filter(({ kind }) => kind !== 'same')).toEqual([
    { kind: 'removed', old: 1, new: 1, text: '-- a/old comment' },
    { kind: 'added', old: 2, new: 1, text: '++ b/new comment' },
  ]);
});

test('a missing line break at the end belongs to its line', () => {
  const { lines } = only(
    parseHunks('@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+a\n\\ No newline at end of file'),
  );
  expect(lines.map(({ endsWithoutNewline }) => endsWithoutNewline)).toEqual([true, true]);
});

test('a patch that was cut off gives the lines there are', () => {
  expect(only(parseHunks('@@ -1,9 +1,9 @@\n a\n-b\n')).lines).toHaveLength(2);
  expect(parseHunks('')).toEqual([]);
});

// Old: a b c d … ; new: a B1 B2 c d …, and a second change further down.
const twoHunks = parseHunks(
  ['@@ -1,3 +1,4 @@', ' a', '-b', '+B1', '+B2', ' c', '@@ -10,2 +11,1 @@', ' j', '-k'].join('\n'),
);

test('lines are found on both sides', () => {
  expect(findLine(twoHunks, 'new', 3)?.text).toBe('B2');
  expect(findLine(twoHunks, 'old', 2)?.text).toBe('b');
  expect(findLine(twoHunks, 'old', 7)).toBeUndefined();
});

test('unchanged lines have a number on the other side, also between hunks', () => {
  const toNew = (line: number) => numberOnOtherSide(twoHunks, 'old', line);
  expect([1, 2, 3, 7, 10, 11, 20].map(toNew)).toEqual([1, undefined, 4, 8, 11, undefined, 20]);
  expect(numberOnOtherSide(twoHunks, 'new', 8)).toBe(7);
  expect(numberOnOtherSide(twoHunks, 'new', 2)).toBeUndefined();
});

test('replaced lines are put side by side', () => {
  const rows = sideBySide(twoHunks[0]?.lines ?? []);
  expect(rows.map(({ left, right }) => [left?.text, right?.text])).toEqual([
    ['a', 'a'],
    ['b', 'B1'],
    [undefined, 'B2'],
    ['c', 'c'],
  ]);
});

test('word changes point at the words that differ', () => {
  const before = 'const total = price * count;';
  const after = 'const total = price * (count + 1);';
  const changes = wordChanges(before, after);
  expect(changes?.old).toEqual([]);
  expect(changes?.new.map(([start, end]) => after.slice(start, end))).toEqual(['(', ' + 1)']);
  expect(wordChanges('same', 'same')).toEqual({ old: [], new: [] });
});

test('lines with nothing in common have no word changes', () => {
  expect(wordChanges('return null;', 'throw new Error(message)')).toBeUndefined();
  expect(wordChanges('x '.repeat(5_000), 'y')).toBeUndefined();
});

/** A diff that adds a whole file. */
function added(lines: string[], start = 1): Hunk[] {
  const body = lines.map((line) => `+${line}`).join('\n');
  return parseHunks(`@@ -0,0 +${start},${lines.length} @@\n${body}`);
}

const original = ['function a() {', '  one();', '}', '', 'function b() {', '  two();', '}'];

test('a remark follows its code when lines are added above', () => {
  const anchor = createAnchor(added(original), 'new', 6, 7);
  if (!anchor) throw new Error('No anchor');
  expect(moveAnchor(anchor, added(['// new', '', ...original]))).toMatchObject({
    start: 8,
    end: 9,
  });
});

test('a remark on repeated code follows the place with the same surroundings', () => {
  const anchor = createAnchor(added(original), 'new', 7, 7);
  if (!anchor) throw new Error('No anchor');
  expect(moveAnchor(anchor, added([...original.slice(3), ...original.slice(0, 3)]))?.start).toBe(4);
});

test('a remark on code that changed or went away is not placed anywhere', () => {
  const anchor = createAnchor(added(original), 'new', 6, 6);
  if (!anchor) throw new Error('No anchor');
  expect(moveAnchor(anchor, added(original.with(5, '  three();')))).toBeUndefined();
  expect(moveAnchor(anchor, [])).toBeUndefined();

  const bracket = createAnchor(added(original), 'new', 3, 3);
  if (!bracket) throw new Error('No anchor');
  expect(moveAnchor(bracket, added(['x', 'y', 'z', 'q', '}', 'w']))).toBeUndefined();
});

test('only lines that the diff shows together can carry a remark', () => {
  expect(createAnchor(twoHunks, 'new', 3, 11)).toBeUndefined();
  expect(createAnchor(twoHunks, 'old', 5, 5)).toBeUndefined();
  expect(createAnchor(twoHunks, 'new', 4, 3)).toBeUndefined();
  expect(createAnchor(twoHunks, 'old', 1, 3)?.lines).toEqual(['a', 'b', 'c']);
});

test('lines added since an earlier version are found after a rebase', () => {
  expect(addedSince(added(['a', 'b']), added(['a', 'new', 'b', 'b'], 40))).toEqual([41, 43]);
});

test('300 files with 20,000 changed lines are read, anchored and compared quickly', () => {
  const hunk = Array.from({ length: 34 }, (_, line) => [
    `-  const value${line} = compute(${line});`,
    `+  const value${line} = compute(${line + 1});`,
  ]).flat();
  const diff = Array.from({ length: 300 }, (_, index) =>
    [
      `diff --git a/src/f${index}.ts b/src/f${index}.ts`,
      `--- a/src/f${index}.ts`,
      `+++ b/src/f${index}.ts`,
      '@@ -1,34 +1,34 @@',
      ...hunk,
    ].join('\n'),
  ).join('\n');

  const startedAt = performance.now();
  const files = parseDiff(diff);
  for (const { hunks } of files) {
    const anchor = createAnchor(hunks, 'new', 20, 20);
    if (!anchor || !moveAnchor(anchor, hunks)) throw new Error('Lost the anchor');
    addedSince(hunks, hunks);
  }
  const elapsed = performance.now() - startedAt;
  expect(files.flatMap(({ hunks }) => hunks.flatMap(({ lines }) => lines))).toHaveLength(20_400);
  expect(elapsed).toBeLessThan(1_000);
});

test('one very large file is read quickly', () => {
  const lines = Array.from({ length: 200_000 }, (_, index) => `line ${index}`);
  const startedAt = performance.now();
  expect(only(added(lines)).lines).toHaveLength(200_000);
  expect(performance.now() - startedAt).toBeLessThan(2_000);
});
