import { expect, test } from 'bun:test';
import type { TerminalSpace } from '@eng/contracts';
import { findPlace, spaceName, tabName, titleOf } from './places';

const tab = (id: string, columns: string[][], zoomed: string | null = null) => ({
  ...{ id, name: null, columns, zoomed },
});
const spaces: TerminalSpace[] = [
  { id: 's1', name: null, tabs: [tab('t1', [['a', 'b'], ['c']]), tab('t2', [['d']])] },
  { id: 's2', name: 'Web', tabs: [tab('t3', [['e'], ['f']], 'f')] },
];
const at = (place: Parameters<typeof findPlace>[1]) => {
  const found = findPlace(spaces, place);
  return found && [found.space.id, found.tab.id, found.terminal];
};

test('a terminal is followed to wherever it was moved', () => {
  expect(at({ space: 's2', tab: 't3', terminal: 'c' })).toEqual(['s1', 't1', 'c']);
});

test('when it is gone, the closest that is left is shown', () => {
  expect(at({ space: 's1', tab: 't2', terminal: 'x' })).toEqual(['s1', 't2', 'd']);
  expect(at({ space: 's2', tab: 'x', terminal: 'x' })).toEqual(['s2', 't3', 'f']);
  expect(at({})).toEqual(['s1', 't1', 'a']);
  expect(findPlace([], { space: 's1' })).toBeUndefined();
});

test('one that hides behind a zoomed one is not the current one', () => {
  expect(at({ terminal: 'e' })).toEqual(['s2', 't3', 'f']);
});

test('names say what is there until somebody gives one', () => {
  const all = {
    terminals: [
      { id: 'a', kind: 'agent' as const, title: 'Fix the refund', running: null },
      { id: 'd', kind: 'shell' as const, title: '/home/sam/web/', running: null },
      { id: 'e', kind: 'shell' as const, title: '/', running: 'vim' },
    ],
  };
  const [first, second] = spaces;
  if (!first?.tabs[1] || !second) throw new Error('It has them');
  expect(spaceName(all, first)).toBe('Fix the refund');
  expect(spaceName(all, second)).toBe('Web');
  expect(tabName(all, first.tabs[1])).toBe('web');
  expect(titleOf(all, 'e')).toBe('vim in /');
  expect(titleOf(all, 'gone')).toBe('Terminal');
});
