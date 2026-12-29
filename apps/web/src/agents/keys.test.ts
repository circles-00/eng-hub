import { expect, test } from 'bun:test';
import { enterDoes, type PressedKey } from './keys';

const enter: PressedKey = {
  ...{ key: 'Enter', shiftKey: false, ctrlKey: false, metaKey: false },
  ...{ repeat: false, isComposing: false },
};

test('Enter sends or queues, and with Ctrl or Command it sends now', () => {
  expect(enterDoes(enter, false)).toBe('later');
  expect(enterDoes({ ...enter, ctrlKey: true }, false)).toBe('now');
  expect(enterDoes({ ...enter, metaKey: true }, false)).toBe('now');
});

test('a new line, a character being built and other keys stay with the box', () => {
  expect(enterDoes({ ...enter, shiftKey: true }, false)).toBeUndefined();
  expect(enterDoes({ ...enter, isComposing: true }, false)).toBeUndefined();
  expect(enterDoes({ ...enter, key: 'a' }, false)).toBeUndefined();
});

test('holding it down sends once', () => {
  expect(enterDoes({ ...enter, repeat: true }, false)).toBe('nothing');
  expect(enterDoes({ ...enter, repeat: true, ctrlKey: true }, false)).toBe('nothing');
});

test('on a touch screen it makes a new line', () => {
  expect(enterDoes(enter, true)).toBeUndefined();
  expect(enterDoes({ ...enter, ctrlKey: true }, true)).toBe('now');
});
