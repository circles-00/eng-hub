import { expect, test } from 'bun:test';
import { readIcsFeed } from '../index';

const week = { from: '2026-12-28T00:00:00Z', to: '2027-01-04T00:00:00Z' };

function read(events: string[], { from, to } = week, before = '') {
  const icsText = [
    'BEGIN:VCALENDAR',
    before,
    ...events.map((event) => `BEGIN:VEVENT\n${event}\nEND:VEVENT`),
    'END:VCALENDAR',
  ].join('\n');
  return readIcsFeed({
    icsText,
    calendarId: 'c',
    calendarLabel: 'Work',
    provider: 'ics',
    windowStartMs: Date.parse(from),
    windowEndMs: Date.parse(to),
  });
}

async function startsOf(event: string, window = week) {
  const { events, leftOut } = await read([`UID:a\n${event}`], window);
  expect(leftOut).toEqual({ unreadable: 0, tooMany: 0 });
  return events.map(({ startAt }) => startAt.replace(':00.000Z', 'Z'));
}

const everyDay = [28, 29, 30, 31].map((day) => `2026-12-${day}T10:00Z`);

test.each([
  [
    'keeps the local time when the clocks change',
    'DTSTART;TZID=Europe/Berlin:20260706T093000\nRRULE:FREQ=WEEKLY;BYDAY=MO,TU',
    ['2026-12-28T08:30Z', '2026-12-29T08:30Z'],
  ],
  [
    'skips a date that was taken out',
    'DTSTART;TZID=Europe/Berlin:20260706T093000\nRRULE:FREQ=WEEKLY;BYDAY=MO,TU\nEXDATE;TZID=Europe/Berlin:20261229T093000',
    ['2026-12-28T08:30Z'],
  ],
  [
    'repeats daily on weekdays only',
    'DTSTART:20261224T100000Z\nRRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR',
    [...everyDay, '2027-01-01T10:00Z'],
  ],
  [
    'knows the last Tuesday of a month',
    'DTSTART:20260127T100000Z\nRRULE:FREQ=MONTHLY;BYDAY=-1TU',
    ['2026-12-29T10:00Z'],
  ],
  [
    'knows that the first Monday is not this week',
    'DTSTART:20260601T100000Z\nRRULE:FREQ=MONTHLY;BYDAY=1MO',
    [],
  ],
  [
    'knows the last working day of a month',
    'DTSTART:20260130T100000Z\nRRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
    ['2026-12-31T10:00Z'],
  ],
  [
    'goes on for years',
    'DTSTART:20220101T100000Z\nRRULE:FREQ=DAILY;UNTIL=20261231T100000Z',
    everyDay,
  ],
  [
    'stops after a count',
    'DTSTART:20261225T100000Z\nRRULE:FREQ=DAILY;COUNT=5',
    everyDay.slice(0, 2),
  ],
  [
    'stops at a local end date',
    'DTSTART;TZID=Europe/Berlin:20261201T110000\nRRULE:FREQ=DAILY;UNTIL=20261229',
    everyDay.slice(0, 2),
  ],
  [
    'counts every second week from the first',
    'DTSTART:20261216T100000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2;WKST=MO;BYDAY=WE,TU',
    ['2026-12-29T10:00Z', '2026-12-30T10:00Z'],
  ],
  [
    'skips months without a 31st',
    'DTSTART:20260831T100000Z\nRRULE:FREQ=MONTHLY',
    ['2026-12-31T10:00Z'],
  ],
  [
    'reads the time zone names of Outlook',
    'DTSTART;TZID="W. Europe Standard Time":20261229T093000',
    ['2026-12-29T08:30Z'],
  ],
  [
    'reads an added date',
    'DTSTART:20261201T100000Z\nRDATE:20261230T120000Z',
    ['2026-12-30T12:00Z'],
  ],
  [
    'repeats whole days',
    'DTSTART;VALUE=DATE:20260601\nRRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20261230T000000Z\nEXDATE;VALUE=DATE:20261222',
    ['2026-12-29T00:00Z'],
  ],
])('%s', async (_, event, starts) => {
  expect(await startsOf(event)).toEqual(starts);
});

test('one occurrence that was moved or cancelled replaces the original', async () => {
  const daily = 'DTSTART;TZID=Europe/Berlin:20260706T110000\nRRULE:FREQ=DAILY;BYDAY=MO,TU,WE';
  const { events } = await read([
    `UID:a\nSUMMARY:Standup\n${daily}`,
    'UID:a\nSUMMARY:Standup, later\nRECURRENCE-ID;TZID=Europe/Berlin:20261229T110000\nDTSTART;TZID=Europe/Berlin:20261231T150000',
    'UID:a\nSTATUS:CANCELLED\nRECURRENCE-ID;TZID=Europe/Berlin:20261230T110000\nDTSTART;TZID=Europe/Berlin:20261230T110000',
  ]);
  expect(events.map(({ title, startAt }) => [title, startAt])).toEqual([
    ['Standup', '2026-12-28T10:00:00.000Z'],
    ['Standup, later', '2026-12-31T14:00:00.000Z'],
  ]);
});

test('a whole-day event ends on the day before its end date', async () => {
  const { events } = await read(['DTSTART;VALUE=DATE:20261229\nDTEND;VALUE=DATE:20261231']);
  expect(events[0]).toMatchObject({
    allDay: true,
    startAt: '2026-12-29T00:00:00.000Z',
    endAt: '2026-12-31T00:00:00.000Z',
  });
});

test('a time without a zone is in the zone of the calendar', async () => {
  const { events } = await read(
    ['DTSTART:20261229T100000'],
    week,
    'X-WR-TIMEZONE:America/New_York',
  );
  expect(events[0]?.startAt).toBe('2026-12-29T15:00:00.000Z');
});

test.each([
  'DTSTART:20261229T100000Z\nDURATION:P999999999D',
  'DTSTART:20261229T100000Z\nDTEND:20261228T100000Z',
  'DTSTART:99999999T999999Z',
  'DTSTART;TZID=Nowhere/Land:20261229T100000',
  'DTSTART:20261229T100000Z\nRRULE:FREQ=DAILY;COUNT=abc',
  'DTSTART:20261229T100000Z\nRRULE:FREQ=SECONDLY',
])('an event that makes no sense is left out and counted: %s', async (event) => {
  const { events, leftOut } = await read([event, 'DTSTART:20261229T100000Z']);
  expect(events).toHaveLength(1);
  expect(leftOut).toEqual({ unreadable: 1, tooMany: 0 });
});

test('a rule made to be slow ends soon', async () => {
  const all = (count: number) => Array.from({ length: count }, (_, index) => index).join(',');
  const startedAt = performance.now();
  await read([
    'DTSTART:20200101T100000Z\nRRULE:FREQ=DAILY;INTERVAL=999999999',
    'DTSTART:20200101T100000Z\nRRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30',
    `DTSTART:20200101T100000Z\nRRULE:FREQ=YEARLY;BYDAY=MO;BYHOUR=${all(24)};BYMINUTE=${all(60)};BYSECOND=${all(60)}`,
  ]);
  expect(performance.now() - startedAt).toBeLessThan(3_000);
});

test('20,000 daily events are cut to the first ones, and the hub gets its turns meanwhile', async () => {
  const event = 'DTSTART;TZID=Europe/Berlin:20230101T100000\nRRULE:FREQ=DAILY';
  let longestWait = 0;
  let last = performance.now();
  const ticking = setInterval(() => {
    longestWait = Math.max(longestWait, performance.now() - last);
    last = performance.now();
  }, 5);
  const { events, leftOut } = await read(
    Array.from({ length: 20_000 }, (_, i) => `UID:${i}\n${event}`),
  );
  clearInterval(ticking);
  expect(events).toHaveLength(500);
  expect(events[0]?.startAt).toBe('2026-12-28T09:00:00.000Z');
  expect(leftOut.tooMany).toBeGreaterThan(20_000);
  expect(longestWait).toBeLessThan(1_000);
}, 20_000);

test('only a link whose own host is a meeting service joins a meeting', async () => {
  const join = async (event: string) =>
    (await read([`DTSTART:20261229T100000Z\n${event}`])).events[0]?.meetingUrl;
  const teams = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=xyz';
  expect(await join(`DESCRIPTION:Agenda https://acme.com/a\\nJoin: ${teams}`)).toBe(teams);
  expect(await join('LOCATION:https://acme.zoom.us/j/123?pwd=x')).toBe(
    'https://acme.zoom.us/j/123?pwd=x',
  );
  for (const link of [
    'https://evil.example/?x=https://meet.google.com/abc-defg-hij',
    'https://zoom.us.evil.example/j/1',
    'https://zoom.us@evil.example/j/1',
    'https://evilzoom.us/j/1',
    'http://zoom.us/j/1',
    'javascript:alert(1)',
  ]) {
    expect(await join(`URL:${link}`)).toBeNull();
  }
});
