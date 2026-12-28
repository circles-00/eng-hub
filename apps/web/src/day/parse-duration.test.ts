import { expect, test } from 'bun:test';
import { parseDuration } from './parse-duration';

test.each([
  ['1h 30m', 90],
  ['1h30', 90],
  ['1h30m', 90],
  ['90m', 90],
  ['90 min', 90],
  ['1.5h', 90],
  ['1,5 h', 90],
  ['1:30', 90],
  ['0:05', 5],
  [' 2 Hours ', 120],
  ['2 hours 5 minutes', 125],
  ['0.33h', 20],
  ['24h', 1_440],
])('reads %s as %d minutes', (typed, minutes) => {
  expect(parseDuration(typed)).toEqual({ seconds: minutes * 60 });
});

test.each([
  ['', 'Enter how long'],
  ['2', 'Write 2h or 2m'],
  ['1.5', 'Write 1.5h or 1.5m'],
  ['0m', 'at least 1 minute'],
  ['25h', 'at most 24 hours'],
  ['24:01', 'at most 24 hours'],
  ['1:75', 'Write it like'],
  ['1h 75m', 'Write it like'],
  ['1.5h 30m', 'Write it like'],
  ['-1h', 'Write it like'],
  ['an hour', 'Write it like'],
])('says what is wrong with “%s”', (typed, problem) => {
  expect(parseDuration(typed)).toEqual({ problem: expect.stringContaining(problem) });
});
