import { expect, test } from 'bun:test';
import type { Arrangement, TerminalTab } from '@eng/contracts';
import { arrange, place, rearrange, terminalsOf } from './arrangement';

const tab = (id: string, columns: string[][], more: Partial<TerminalTab> = {}): TerminalTab => ({
  ...{ id, name: null, columns, zoomed: null },
  ...more,
});
const space = (id: string, ...tabs: TerminalTab[]) => ({ id, name: null, tabs });
const kept: Arrangement = {
  spaces: [
    space(
      's1',
      tab('t1', [['a', 'b'], ['c']], { name: 'Refunds', zoomed: 'b' }),
      tab('t2', [['d']]),
    ),
    space('s2', tab('t3', [['e']])),
  ],
};
const all = ['a', 'b', 'c', 'd', 'e'];
const columnsIn = (arrangement: Arrangement | undefined) =>
  arrangement?.spaces.map(({ tabs }) => tabs.map(({ columns }) => columns));

test('what is kept stays as it is while its terminals run, and nothing kept is changed by reading', () => {
  const before = structuredClone(kept);
  expect(arrange(kept, all)).toEqual(kept);
  arrange(kept, ['a', 'new']);
  expect(kept).toEqual(before);
});

test('what ended goes, with the tab and the space that only had that', () => {
  const now = arrange(kept, ['a', 'c']);
  expect(now).toEqual({
    spaces: [space('s1', tab('t1', [['a'], ['c']], { name: 'Refunds', zoomed: null }))],
  });
  expect(arrange(kept, [])).toEqual({ spaces: [] });
});

test('one without a place gets a space, and an agent that goes on comes back to its shells', () => {
  const alone = space('agent', tab('agent', [['agent']]));
  expect(arrange(null, ['agent'])).toEqual({ spaces: [alone] });
  const beside = { spaces: [space('agent', tab('agent', [['shell']]))] };
  expect(columnsIn(arrange(beside, ['agent', 'shell']))).toEqual([[[['agent'], ['shell']]]]);
  const own = { spaces: [space('agent', tab('t', [['shell']]))] };
  expect(columnsIn(arrange(own, ['agent', 'shell']))).toEqual([[[['agent']], [['shell']]]]);
  const twice = { spaces: [space('x', tab('t', [['a'], ['a']]))] };
  expect(columnsIn(arrange(twice, ['a']))).toEqual([[[['a']]]]);
});

test('a new one goes beside, below, in a tab or in a space, and shows', () => {
  const at = (where: 'right' | 'below' | 'tab' | 'space', from: string | null = 'a') =>
    place(kept, 'new', { from, place: where });
  expect(columnsIn(at('right'))?.[0]?.[0]).toEqual([['a', 'b'], ['new'], ['c']]);
  expect(columnsIn(at('below'))?.[0]?.[0]).toEqual([['a', 'new', 'b'], ['c']]);
  expect(at('below')?.spaces[0]?.tabs[0]?.zoomed).toBeNull();
  expect(at('tab')?.spaces[0]?.tabs[2]).toEqual(tab('new', [['new']]));
  expect(at('space', null)?.spaces[2]).toEqual(space('new', tab('new', [['new']])));
  expect(at('right', 'gone')).toBeUndefined();
  expect(at('tab', null)).toBeUndefined();
});

test('a name is given and taken away, by kind and ID', () => {
  const name = (what: 'tab' | 'space', id: string, value: string) =>
    rearrange(kept, { do: 'rename', what, id, name: value }, 'n');
  expect(name('space', 's2', 'Web')?.spaces[1]?.name).toBe('Web');
  expect(name('tab', 't1', '')?.spaces[0]?.tabs[0]?.name).toBeNull();
  expect(name('tab', 's2', 'Web')).toBeUndefined();
});

test('zooming out leaves one that somebody else zoomed', () => {
  const zoom = (id: string, on: boolean) => rearrange(kept, { do: 'zoom', id, on }, 'n');
  expect(zoom('c', true)?.spaces[0]?.tabs[0]?.zoomed).toBe('c');
  expect(zoom('b', false)?.spaces[0]?.tabs[0]?.zoomed).toBeNull();
  expect(zoom('c', false)?.spaces[0]?.tabs[0]?.zoomed).toBe('b');
  expect(zoom('gone', true)).toBeUndefined();
});

test('a terminal moves beside another, to a tab and to a space, and leaves nothing empty', () => {
  const move = (id: string, to: Parameters<typeof moveTo>[1]) => moveTo(id, to);
  const moveTo = (
    id: string,
    to: { side: 'right' | 'below'; of: string } | { space: string | null },
  ) => rearrange(kept, { do: 'move', id, to }, 'n');
  expect(columnsIn(move('e', { side: 'below', of: 'c' }))).toEqual([
    [
      [
        ['a', 'b'],
        ['c', 'e'],
      ],
      [['d']],
    ],
  ]);
  expect(columnsIn(move('a', { space: 's2' }))).toEqual([
    [[['b'], ['c']], [['d']]],
    [[['e']], [['a']]],
  ]);
  expect(move('a', { space: null })?.spaces[2]).toEqual(space('n', tab('n', [['a']])));
  expect(move('a', { side: 'right', of: 'a' })).toEqual(kept);
  expect(move('a', { side: 'right', of: 'gone' })).toBeUndefined();
  expect(move('gone', { space: null })).toBeUndefined();
  expect(move('a', { space: 'gone' })).toBeUndefined();
});

test('a tab moves before another, to the end and to a space of its own', () => {
  const move = (id: string, to: { before: string } | { space: string | null }) =>
    rearrange(kept, { do: 'move_tab', id, to }, 'n');
  const ids = (now: Arrangement | undefined) =>
    now?.spaces.map(({ id, tabs }) => [id, ...tabs.map((each) => each.id)]);
  expect(ids(move('t2', { before: 't1' }))).toEqual([
    ['s1', 't2', 't1'],
    ['s2', 't3'],
  ]);
  expect(ids(move('t1', { space: 's1' }))).toEqual([
    ['s1', 't2', 't1'],
    ['s2', 't3'],
  ]);
  expect(ids(move('t3', { before: 't2' }))).toEqual([['s1', 't1', 't3', 't2']]);
  expect(ids(move('t1', { space: null }))).toEqual([
    ['s1', 't2'],
    ['s2', 't3'],
    ['n', 't1'],
  ]);
  expect(move('t1', { space: null })?.spaces[2]?.tabs[0]?.name).toBe('Refunds');
  expect(move('t1', { before: 't1' })).toEqual(kept);
  expect(move('t1', { before: 'gone' })).toBeUndefined();
  expect(move('gone', { space: null })).toBeUndefined();
});

test('the terminals of a tab and of a space', () => {
  expect(terminalsOf(kept, { what: 'space', id: 's1' })).toEqual(['a', 'b', 'c', 'd']);
  expect(terminalsOf(kept, { what: 'tab', id: 't1' })).toEqual(['a', 'b', 'c']);
  expect(terminalsOf(kept, { what: 'terminal', id: 'c' })).toEqual(['c']);
  expect(terminalsOf(kept, { what: 'tab', id: 'gone' })).toEqual([]);
});
