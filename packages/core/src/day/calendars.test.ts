import { expect, test } from 'bun:test';
import {
  createFakeCalendarFeeds,
  createFakeClock,
  createFakeRunningTimer,
  createFakeWorkspaceContexts,
  createFakeWorkspaces,
} from '@eng/testing';
import {
  addCalendar,
  type CalendarFeedRead,
  type CalendarFeeds,
  listCalendars,
  readCalendarEvents,
  readToday,
  removeCalendar,
  syncCalendars,
  syncDueCalendars,
  updateCalendar,
} from '../index';

const address = 'https://outlook.office365.com/owa/calendar/secret-token/calendar.ics';
const feedOf = (...events: string[]) =>
  [
    'BEGIN:VCALENDAR',
    ...events.map((event, index) => `BEGIN:VEVENT\nUID:${index}\n${event}\nEND:VEVENT`),
    'END:VCALENDAR',
  ].join('\n');
const review = 'SUMMARY:Review\nDTSTART:20261229T100000Z\nDTEND:20261229T110000Z';

function setUp(calendarFeeds: CalendarFeeds) {
  const clock = createFakeClock('2026-12-29T08:00:00.000Z');
  const contexts = createFakeWorkspaceContexts(clock);
  const workspace = contexts.create('acme');
  return {
    clock,
    workspace,
    services: { clock, calendarFeeds },
    add: () =>
      addCalendar(
        workspace,
        { clock, calendarFeeds },
        { provider: 'outlook', label: 'Work', url: address },
      ),
    schedule: (tz = 'UTC') =>
      readToday(
        {
          clock,
          contexts,
          workspaces: createFakeWorkspaces(),
          runningTimer: createFakeRunningTimer(),
          listAgents: () => [],
          listQuestions: () => [],
        },
        workspace,
        { tz },
      ).schedule,
  };
}

/** Answers only when told to. */
function createSlowFeeds() {
  const waiting: ((read: CalendarFeedRead) => void)[] = [];
  const calendarFeeds: CalendarFeeds = {
    refusal: () => null,
    read: () => new Promise((resolve) => waiting.push(resolve)),
  };
  return {
    calendarFeeds,
    answer: (text: string) => {
      for (const resolve of waiting.splice(0)) resolve({ ok: true, text });
    },
  };
}

test('an added calendar fills Today, and its address stays secret', async () => {
  const { workspace, add, schedule } = setUp(createFakeCalendarFeeds(() => feedOf(review)));
  expect(await add()).toMatchObject({ ok: true, value: { host: 'outlook.office365.com' } });
  expect(JSON.stringify(listCalendars(workspace))).not.toContain('secret-token');
  expect(schedule()).toMatchObject({ syncProblem: null, events: [{ title: 'Review' }] });
});

test('an address the hub may not read is refused and not saved', async () => {
  const { workspace, add } = setUp({
    ...createFakeCalendarFeeds(() => undefined),
    refusal: () => 'Not this one.',
  });
  expect(await add()).toMatchObject({ ok: false, problem: { message: 'Not this one.' } });
  expect(listCalendars(workspace)).toEqual([]);
});

test('the user is told what a calendar could not show', async () => {
  const { workspace, add, schedule } = setUp(
    createFakeCalendarFeeds(() =>
      feedOf(
        review,
        'DTSTART:20261229T100000Z\nDURATION:P999999999D',
        ...Array.from({ length: 600 }, () => review),
      ),
    ),
  );
  await add();
  expect(listCalendars(workspace)[0]?.lastSync).toMatchObject({
    eventCount: 500,
    problem: null,
    notice:
      '101 events left out, because this calendar holds too many. 1 event left out, because the time or the repetition could not be read.',
  });
  const today = schedule();
  expect(today.events).toHaveLength(100);
  expect(today.syncProblem).toContain('Only the first 100 of 500');
});

test('a sync that fails waits for the normal interval, and keeps what was there', async () => {
  let isDown = false;
  let reads = 0;
  const { clock, workspace, services, add, schedule } = setUp(
    createFakeCalendarFeeds(() => {
      reads += 1;
      return isDown ? undefined : feedOf(review);
    }),
  );
  await add();
  isDown = true;
  clock.advance(30 * 60_000);
  await syncDueCalendars(workspace, services);
  clock.advance(60_000);
  await syncDueCalendars(workspace, services);
  expect(reads).toBe(2);
  expect(schedule()).toMatchObject({
    syncProblem: 'Work: No such calendar.',
    events: [{ title: 'Review' }],
  });
});

test('a calendar removed or changed while it syncs stays that way', async () => {
  const slow = createSlowFeeds();
  const { workspace, services, add, schedule } = setUp(slow.calendarFeeds);
  const adding = add();
  slow.answer(feedOf());
  const added = await adding;
  if (!added.ok) throw new Error('not added');

  const renamed = syncCalendars(workspace, services);
  await updateCalendar(workspace, services, added.value.id, { label: 'Renamed' });
  slow.answer(feedOf(review));
  await renamed;
  expect(schedule().events[0]?.calendarLabel).toBe('Renamed');

  const removed = syncCalendars(workspace, services);
  removeCalendar(workspace, added.value.id);
  slow.answer(feedOf(review));
  await removed;
  expect(listCalendars(workspace)).toEqual([]);
  expect(workspace.calendarEvents.list()).toEqual([]);
});

test('a whole-day event shows on its own dates in every time zone', async () => {
  const { add, schedule } = setUp(
    createFakeCalendarFeeds(() =>
      feedOf(
        ...['28', '29', '30'].map((day) => `SUMMARY:On ${day}\nDTSTART;VALUE=DATE:202612${day}`),
      ),
    ),
  );
  await add();
  for (const tz of ['UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Tokyo']) {
    const { events } = schedule(tz);
    // At 08:00 UTC it is the 29th in all of them.
    expect(events.map(({ title }) => title)).toEqual(['On 29']);
  }
});

test('readCalendarEvents returns events across a multi-day range and hides disabled calendars', async () => {
  const { clock, workspace, services, add } = setUp(
    createFakeCalendarFeeds(() =>
      feedOf(
        'SUMMARY:Monday Standup\nDTSTART:20261228T090000Z\nDTEND:20261228T093000Z',
        'SUMMARY:Tuesday Review\nDTSTART:20261229T100000Z\nDTEND:20261229T110000Z',
        'SUMMARY:New Year Day\nDTSTART;VALUE=DATE:20270101',
        'SUMMARY:Next Week\nDTSTART:20270106T100000Z\nDTEND:20270106T110000Z',
      ),
    ),
  );
  const added = await add();
  if (!added.ok) throw new Error('not added');

  const week = readCalendarEvents(workspace, clock, {
    from: '2026-12-28',
    to: '2027-01-03',
    tz: 'UTC',
  });
  expect(week.events.map(({ title }) => title)).toEqual([
    'New Year Day',
    'Monday Standup',
    'Tuesday Review',
  ]);

  await updateCalendar(workspace, services, added.value.id, { enabled: false });
  const afterDisable = readCalendarEvents(workspace, clock, {
    from: '2026-12-28',
    to: '2027-01-03',
    tz: 'UTC',
  });
  expect(afterDisable.events).toEqual([]);
  expect(afterDisable.calendars[0]?.enabled).toBe(false);
});
