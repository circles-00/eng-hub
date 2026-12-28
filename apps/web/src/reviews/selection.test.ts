import { expect, test } from 'bun:test';
import type { Change } from '@eng/contracts';
import { olderThan, select, selectGroup } from './selection';

const ids = ['a', 'b', 'c', 'd'];
const sorted = (set: Set<string>) => [...set].sort();

test('one press selects one, and another takes it back', () => {
  const once = select(new Set(), ids, 'b', undefined);
  expect(sorted(once)).toEqual(['b']);
  expect(sorted(select(once, ids, 'b', undefined))).toEqual([]);
});

test('a range goes both ways and follows the last press', () => {
  expect(sorted(select(new Set(['a']), ids, 'c', 'a'))).toEqual(['a', 'b', 'c']);
  expect(sorted(select(new Set(['d']), ids, 'b', 'd'))).toEqual(['b', 'c', 'd']);
  expect(sorted(select(new Set(ids), ids, 'b', 'c'))).toEqual(['a', 'd']);
});

test('a range from something that is gone selects only what was pressed', () => {
  expect(sorted(select(new Set(), ids, 'c', 'gone'))).toEqual(['c']);
});

test('a group is completed first, and only then cleared', () => {
  expect(sorted(selectGroup(new Set(['a']), ['a', 'b']))).toEqual(['a', 'b']);
  expect(sorted(selectGroup(new Set(['a', 'b', 'c']), ['a', 'b']))).toEqual(['c']);
});

test('older than counts from when a change was opened', () => {
  const now = Date.parse('2026-02-01T12:00:00.000Z');
  const change = (id: string, createdAt: string) => ({ id, createdAt }) as Change;
  const changes = [
    change('old', '2026-01-01T12:00:00.000Z'),
    change('exact', '2026-01-25T12:00:00.000Z'),
    change('new', '2026-01-31T12:00:00.000Z'),
  ];
  expect(olderThan(changes, 7, now)).toEqual(['old']);
});
