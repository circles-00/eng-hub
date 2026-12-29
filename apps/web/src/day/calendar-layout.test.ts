import { expect, test } from 'bun:test';
import type { TodayCalendarEvent } from '@eng/contracts';
import {
  eventOccursOnDay,
  layoutDayEvents,
  monthGridDates,
  stepAnchor,
  weekDates,
} from './calendar-layout';

const makeEvent = (
  id: string,
  startAt: string,
  endAt: string,
  allDay = false,
): TodayCalendarEvent => ({
  id,
  calendarId: 'cal-1',
  calendarLabel: 'Work',
  provider: 'outlook',
  title: `Event ${id}`,
  startAt,
  endAt,
  allDay,
  location: null,
  meetingUrl: null,
  organizer: null,
  status: 'confirmed',
});

test('weekDates returns Monday through Sunday for any anchor day', () => {
  // 2026-12-29 is Tuesday
  expect(weekDates('2026-12-29')).toEqual([
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
    '2027-01-03',
  ]);
});

test('monthGridDates spans complete Monday-to-Sunday weeks', () => {
  const grid = monthGridDates('2026-12-29');
  expect(grid.length % 7).toBe(0);
  expect(grid[0]).toBe('2026-11-30');
  expect(grid[grid.length - 1]).toBe('2027-01-03');
});

test('stepAnchor advances by day, week, or month', () => {
  expect(stepAnchor('day', '2026-12-31', 1)).toBe('2027-01-01');
  expect(stepAnchor('week', '2026-12-29', -1)).toBe('2026-12-22');
  expect(stepAnchor('month', '2026-01-31', 1)).toBe('2026-02-28');
});

test('layoutDayEvents places overlapping meetings side-by-side and standalone meetings full width', () => {
  const events = [
    makeEvent('a', '2026-12-29T09:00:00.000Z', '2026-12-29T10:00:00.000Z'),
    makeEvent('b', '2026-12-29T09:30:00.000Z', '2026-12-29T10:30:00.000Z'),
    makeEvent('c', '2026-12-29T14:00:00.000Z', '2026-12-29T15:00:00.000Z'),
  ];
  const positioned = layoutDayEvents(events, '2026-12-29', 'UTC');
  expect(
    positioned.map(({ event, column, totalColumns }) => [event.id, column, totalColumns]),
  ).toEqual([
    ['a', 0, 2],
    ['b', 1, 2],
    ['c', 0, 1],
  ]);
});

test('eventOccursOnDay handles whole-day events and midnight boundaries', () => {
  const allDay = makeEvent('d1', '2026-12-29T00:00:00.000Z', '2026-12-30T00:00:00.000Z', true);
  expect(eventOccursOnDay(allDay, '2026-12-28', 'UTC')).toBe(false);
  expect(eventOccursOnDay(allDay, '2026-12-29', 'UTC')).toBe(true);
  expect(eventOccursOnDay(allDay, '2026-12-30', 'UTC')).toBe(false);

  const untilMidnight = makeEvent('t1', '2026-12-29T23:00:00.000Z', '2026-12-30T00:00:00.000Z');
  expect(eventOccursOnDay(untilMidnight, '2026-12-29', 'UTC')).toBe(true);
  expect(eventOccursOnDay(untilMidnight, '2026-12-30', 'UTC')).toBe(false);
});
