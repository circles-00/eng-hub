import { expect, test } from 'bun:test';
import { languageOf } from './language-of';
import { tokenize } from './tokenize';
import { piecesOf, tokenKinds } from './tokens';

const kind = (name: (typeof tokenKinds)[number]) => tokenKinds.indexOf(name);

test('a line is cut where its colour or a changed word starts', () => {
  const tokens = [5, kind('keyword'), 1, 0, 4, kind('constant')];
  expect(piecesOf('const name = 1', tokens, [[8, 12]])).toEqual([
    { text: 'const', kind: 'keyword', changed: false },
    { text: ' ', kind: '', changed: false },
    { text: 'na', kind: 'constant', changed: false },
    { text: 'me', kind: 'constant', changed: true },
    { text: ' =', kind: '', changed: true },
    { text: ' 1', kind: '', changed: false },
  ]);
});

test('a line without tokens keeps all of its text', () => {
  expect(piecesOf('a b')).toEqual([{ text: 'a b', kind: '', changed: false }]);
  expect(piecesOf('')).toEqual([]);
});

test('tokens name the kinds of code and cover each line', async () => {
  const lines = ['// Why', 'const name = "Ana";', '', 'greet(3);'];
  const [found = []] = await tokenize('typescript', [lines]);
  const pieces = lines.map((line, index) => piecesOf(line, found[index]));
  expect(pieces.map((line) => line.map(({ text }) => text).join(''))).toEqual(lines);
  const kinds = pieces.flat().map(({ text, kind }) => [text.trim(), kind]);
  expect(kinds).toContainEqual(['// Why', 'comment']);
  expect(kinds).toContainEqual(['const', 'keyword']);
  expect(kinds).toContainEqual(['"Ana"', 'string']);
  expect(kinds).toContainEqual(['greet', 'function']);
  expect(kinds).toContainEqual(['3', 'constant']);
});

test.each([
  ['src/a.test.tsx', 'tsx'],
  ['Dockerfile', 'docker'],
  ['deploy/Makefile', 'make'],
  ['.env', 'ini'],
  ['LICENSE', undefined],
  ['constructor', undefined],
])('%s is read as %p', (path, language) => {
  expect(languageOf(path)).toBe(language as ReturnType<typeof languageOf>);
});
