import { expect, test } from 'bun:test';
import { formatAgo, formatDay } from './format-time';

const now = Date.parse('2026-01-10T12:00:00.000Z');

test.each([
  ['2026-01-10T11:59:30.000Z', 'just now'],
  // The hub's clock may be a little ahead.
  ['2026-01-10T12:00:30.000Z', 'just now'],
  ['2026-01-10T11:55:00.000Z', /5 minutes ago/],
  ['2026-01-10T09:00:00.000Z', /3 hours ago/],
  ['2026-01-08T09:00:00.000Z', /2 days ago/],
])('%s is %p', (time, text) => {
  expect(formatAgo(time, now)).toMatch(text);
});

test('after a week it is a date', () => {
  const time = '2026-01-01T09:00:00.000Z';
  expect(formatAgo(time, now)).toBe(formatDay(time));
});
