import { describe, expect, test } from 'bun:test';
import type { Project } from '@eng/contracts';
import type { StoredTimeEntry } from '../ports/records';
import {
  computeTotals,
  dayWindow,
  entryDurationSeconds,
  localDateString,
  newestFirst,
  normalizeTimeZone,
  weekWindow,
} from './time-math';

const webProject: Project = {
  id: 'p-web',
  connectionId: 'c1',
  service: 'github',
  repository: 'acme/web',
  url: 'https://github.com/acme/web',
  baseBranch: 'main',
  jiraKeys: ['WEB', 'UI'],
  checkouts: {},
};

const apiProject: Project = {
  id: 'p-api',
  connectionId: 'c1',
  service: 'github',
  repository: 'acme/api',
  url: 'https://github.com/acme/api',
  baseBranch: 'main',
  jiraKeys: ['API'],
  checkouts: {},
};

const projects = [webProject, apiProject];

function entry(
  id: string,
  ticketKey: string,
  startedAt: string,
  endedAt: string | null,
): StoredTimeEntry {
  return {
    id,
    ticketKey,
    ticketSummary: null,
    startedAt: new Date(startedAt).toISOString(),
    endedAt: endedAt ? new Date(endedAt).toISOString() : null,
    comment: '',
    site: null,
  };
}

describe('midnight rollover', () => {
  test('splits an entry crossing local midnight across the two calendar days accurately', () => {
    const tz = 'America/New_York';
    // Monday 2026-01-05 23:00 EST (-05:00) -> Tuesday 2026-01-06 01:30 EST (-05:00) = 2.5h total
    const overnight = entry(
      'e1',
      'WEB-10',
      '2026-01-05T23:00:00-05:00',
      '2026-01-06T01:30:00-05:00',
    );
    expect(entryDurationSeconds(overnight, 0)).toBe(9_000);

    const mon = dayWindow('2026-01-05', tz);
    const tue = dayWindow('2026-01-06', tz);
    const week = weekWindow('2026-01-05', tz);

    const monTotals = computeTotals([overnight], projects, mon, 0);
    const tueTotals = computeTotals([overnight], projects, tue, 0);
    const weekTotals = computeTotals([overnight], projects, week, 0);

    expect(monTotals.totalSeconds).toBe(3_600); // 1h on Monday
    expect(tueTotals.totalSeconds).toBe(5_400); // 1.5h on Tuesday
    expect(weekTotals.totalSeconds).toBe(9_000); // 2.5h in the week
    expect(weekTotals.byProject).toEqual([{ key: 'p-web', label: 'acme/web', seconds: 9_000 }]);
  });

  test('splits an entry crossing the Sunday-to-Monday week boundary across the two weeks', () => {
    const tz = 'UTC';
    // Sunday 2026-01-11 22:30Z -> Monday 2026-01-12 01:00Z = 1.5h in week 1, 1h in week 2
    const crossWeek = entry('e1', 'API-5', '2026-01-11T22:30:00Z', '2026-01-12T01:00:00Z');
    const week1 = weekWindow('2026-01-11', tz);
    const week2 = weekWindow('2026-01-12', tz);

    expect(week1.firstDay).toBe('2026-01-05');
    expect(week1.lastDay).toBe('2026-01-11');
    expect(week2.firstDay).toBe('2026-01-12');
    expect(week2.lastDay).toBe('2026-01-18');

    expect(computeTotals([crossWeek], projects, week1, 0).totalSeconds).toBe(5_400);
    expect(computeTotals([crossWeek], projects, week2, 0).totalSeconds).toBe(3_600);
  });
});

describe('daylight saving time (DST) transitions', () => {
  test('spring-forward in America/New_York (2026-03-08) is a 23-hour day and totals exact elapsed seconds', () => {
    const tz = 'America/New_York';
    // Clocks jump from 02:00 EST (-05:00) to 03:00 EDT (-04:00) on 2026-03-08.
    const day = dayWindow('2026-03-08', tz);
    expect((day.endMs - day.startMs) / 3_600_000).toBe(23);

    // 01:30 EST -> 03:30 EDT is only 1 real hour (3600s), NOT 2 hours!
    const acrossJump = entry(
      'spring-1',
      'WEB-1',
      '2026-03-08T01:30:00-05:00',
      '2026-03-08T03:30:00-04:00',
    );
    expect(entryDurationSeconds(acrossJump, 0)).toBe(3_600);
    expect(computeTotals([acrossJump], projects, day, 0).totalSeconds).toBe(3_600);

    // Overnight crossing both midnight AND spring-forward:
    // Sat 23:00 EST -> Sun 03:30 EDT = 1h Sat + 2.5h Sun = 3.5h total (not 4.5h)
    const overnightSpring = entry(
      'spring-2',
      'WEB-2',
      '2026-03-07T23:00:00-05:00',
      '2026-03-08T03:30:00-04:00',
    );
    const sat = dayWindow('2026-03-07', tz);
    expect(entryDurationSeconds(overnightSpring, 0)).toBe(12_600);
    expect(computeTotals([overnightSpring], projects, sat, 0).totalSeconds).toBe(3_600);
    expect(computeTotals([overnightSpring], projects, day, 0).totalSeconds).toBe(9_000);
  });

  test('fall-back in America/New_York (2026-11-01) is a 25-hour day and totals exact elapsed seconds', () => {
    const tz = 'America/New_York';
    // Clocks fall back from 02:00 EDT (-04:00) to 01:00 EST (-05:00) on 2026-11-01.
    const day = dayWindow('2026-11-01', tz);
    expect((day.endMs - day.startMs) / 3_600_000).toBe(25);

    // 01:30 EDT (-04:00) -> 02:30 EST (-05:00) is 2 real hours (7200s), NOT 1 hour!
    const acrossFallback = entry(
      'fall-1',
      'API-9',
      '2026-11-01T01:30:00-04:00',
      '2026-11-01T02:30:00-05:00',
    );
    expect(entryDurationSeconds(acrossFallback, 0)).toBe(7_200);
    expect(computeTotals([acrossFallback], projects, day, 0).totalSeconds).toBe(7_200);

    // Overnight crossing both midnight AND fall-back:
    // Sat 23:00 EDT -> Sun 02:30 EST = 1h Sat + 3.5h Sun = 4.5h total
    const overnightFall = entry(
      'fall-2',
      'API-10',
      '2026-10-31T23:00:00-04:00',
      '2026-11-01T02:30:00-05:00',
    );
    const sat = dayWindow('2026-10-31', tz);
    expect(entryDurationSeconds(overnightFall, 0)).toBe(16_200);
    expect(computeTotals([overnightFall], projects, sat, 0).totalSeconds).toBe(3_600);
    expect(computeTotals([overnightFall], projects, day, 0).totalSeconds).toBe(12_600);
  });

  test('Europe/Berlin spring-forward (2026-03-29) and fall-back (2026-10-25) day lengths are 23h and 25h', () => {
    const tz = 'Europe/Berlin';
    const spring = dayWindow('2026-03-29', tz);
    const fall = dayWindow('2026-10-25', tz);
    expect((spring.endMs - spring.startMs) / 3_600_000).toBe(23);
    expect((fall.endMs - fall.startMs) / 3_600_000).toBe(25);
  });
});

describe('time without a start', () => {
  const onDay = (id: string, day: string, seconds: number): StoredTimeEntry => ({
    id,
    ticketKey: 'WEB-1',
    ticketSummary: null,
    comment: '',
    site: null,
    day,
    seconds,
  });

  test.each(['America/New_York', 'Pacific/Kiritimati', 'UTC'])(
    'counts whole on its own day in %s, also one of 23 hours',
    (timeZone) => {
      const entries = [onDay('1', '2026-03-08', 86_400), onDay('2', '2026-03-09', 1_800)];
      const total = (window: ReturnType<typeof dayWindow>) =>
        computeTotals(entries, projects, window, 0).totalSeconds;
      expect(total(dayWindow('2026-03-07', timeZone))).toBe(0);
      expect(total(dayWindow('2026-03-08', timeZone))).toBe(86_400);
      expect(total(dayWindow('2026-03-09', timeZone))).toBe(1_800);
      // The first is on a Sunday, so the week after has only the second.
      expect(total(weekWindow('2026-03-08', timeZone))).toBe(86_400);
      expect(total(weekWindow('2026-03-09', timeZone))).toBe(1_800);
    },
  );

  test('is listed after the timed entries of its day, the last one added first', () => {
    const entries = [
      onDay('a', '2026-01-05', 60),
      // Still the 5th in New York.
      entry('late', 'WEB-1', '2026-01-06T03:00:00Z', '2026-01-06T04:00:00Z'),
      onDay('next', '2026-01-06', 60),
      onDay('b', '2026-01-05', 60),
      entry('early', 'WEB-1', '2026-01-05T14:00:00Z', '2026-01-05T15:00:00Z'),
    ];
    expect(newestFirst(entries, 'America/New_York').map(({ id }) => id)).toEqual([
      'next',
      'late',
      'early',
      'b',
      'a',
    ]);
  });
});

describe('grouping by ticket and project', () => {
  test('groups multiple tickets into mapped workspace projects and unassigned bucket', () => {
    const tz = 'UTC';
    const nowMs = Date.parse('2026-01-05T12:00:00Z');
    const day = dayWindow('2026-01-05', tz);
    const entries: StoredTimeEntry[] = [
      entry('1', 'WEB-1', '2026-01-05T09:00:00Z', '2026-01-05T10:00:00Z'),
      entry('2', 'UI-4', '2026-01-05T10:00:00Z', '2026-01-05T10:30:00Z'),
      entry('3', 'API-2', '2026-01-05T10:30:00Z', '2026-01-05T11:00:00Z'),
      // Running timer for an unmapped Jira project key
      entry('4', 'OPS-7', '2026-01-05T11:30:00Z', null),
    ];

    const totals = computeTotals(entries, projects, day, nowMs);
    expect(totals.totalSeconds).toBe(9_000);
    expect(totals.byTicket).toEqual([
      { key: 'WEB-1', label: 'WEB-1', seconds: 3_600 },
      { key: 'API-2', label: 'API-2', seconds: 1_800 },
      { key: 'OPS-7', label: 'OPS-7', seconds: 1_800 },
      { key: 'UI-4', label: 'UI-4', seconds: 1_800 },
    ]);
    expect(totals.byProject).toEqual([
      { key: 'p-web', label: 'acme/web', seconds: 5_400 },
      { key: 'p-api', label: 'acme/api', seconds: 1_800 },
      { key: 'unassigned', label: 'Unassigned Jira projects', seconds: 1_800 },
    ]);
  });

  test('normalizes invalid timezones to UTC and formats local dates', () => {
    expect(normalizeTimeZone('Not/A_Zone')).toBe('UTC');
    expect(normalizeTimeZone('America/New_York')).toBe('America/New_York');
    expect(localDateString(new Date('2026-01-05T02:00:00Z'), 'America/New_York')).toBe(
      '2026-01-04',
    );
  });
});
