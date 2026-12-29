import { expect, test } from 'bun:test';
import type { Change } from '@eng/contracts';
import { type Arrangement, arrange, authorOptions } from './arrange';
import type { ChangeGroup } from './change-lists';

const change = (id: string, author: string, created: number, updated: number, lines?: number) =>
  ({
    id,
    author,
    createdAt: `2026-01-0${created}T09:00:00.000Z`,
    updatedAt: `2026-01-0${updated}T09:00:00.000Z`,
    draft: id === 'draft',
    unresolvedComments: { old: 2, mid: 0 }[id] ?? null,
    size: lines === undefined ? null : { files: 1, additions: lines, deletions: 0 },
  }) as Change;

const groups = [
  { repository: 'web', changes: [change('old', 'ana', 1, 9, 5), change('draft', 'ben', 4, 4)] },
  { repository: 'api', changes: [change('mid', 'ana', 3, 3, 90), change('new', 'ben', 5, 5, 2)] },
] as ChangeGroup[];

const shown = (wanted: Partial<Arrangement> = {}) =>
  arrange(groups, {
    order: 'newest',
    author: '',
    drafts: 'yes',
    onlyUnresolved: 'no',
    ...wanted,
  }).map(({ repository, changes }) => `${repository}: ${changes.map(({ id }) => id).join(' ')}`);

test('changes and their projects follow the chosen order', () => {
  expect(shown()).toEqual(['api: new mid', 'web: draft old']);
  expect(shown({ order: 'oldest' })).toEqual(['web: old draft', 'api: mid new']);
  expect(shown({ order: 'updated' })).toEqual(['web: old draft', 'api: new mid']);
  expect(shown({ order: 'smallest' })).toEqual(['api: new mid', 'web: old draft']);
});

test('an author and drafts narrow the list, and empty projects leave it', () => {
  expect(shown({ author: 'ana' })).toEqual(['api: mid', 'web: old']);
  expect(shown({ author: 'ben', drafts: 'no' })).toEqual(['api: new']);
  expect(shown({ author: 'gone' })).toEqual([]);
});

test('authors are listed with how many changes they have', () => {
  const labels = (chosen: string) => authorOptions(groups, chosen).map(({ label }) => label);
  expect(labels('')).toEqual(['All authors', 'ana (2)', 'ben (2)']);
  expect(labels('gone')).toEqual(['All authors', 'ana (2)', 'ben (2)', 'gone (0)']);
});

test('only those with unresolved comments, and none that were not read yet', () => {
  expect(shown({ onlyUnresolved: 'yes' })).toEqual(['web: old']);
});
