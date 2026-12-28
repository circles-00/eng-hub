import { expect, test } from 'bun:test';
import { createFakeClock, createFakeSessions } from '@eng/testing';
import {
  endSessions,
  findSession,
  listSessions,
  revokeSession,
  sessionLengthMs,
  startSession,
} from './sessions';

function createStores() {
  return { sessions: createFakeSessions(), clock: createFakeClock() };
}

test('a token finds its session, and is not stored', () => {
  const stores = createStores();
  const token = startSession(stores, 'Chrome on Android');
  expect(findSession(stores, token)?.device).toBe('Chrome on Android');
  expect(findSession(stores, `${token}x`)).toBeUndefined();
  expect(findSession(stores, undefined)).toBeUndefined();
  expect(JSON.stringify(stores.sessions.list())).not.toContain(token);
});

test('a session ends after its time, however busy it was', () => {
  const stores = createStores();
  const token = startSession(stores, 'Chrome on Android');
  stores.clock.advance(sessionLengthMs - 1);
  expect(findSession(stores, token)).toBeDefined();
  stores.clock.advance(1);
  expect(findSession(stores, token)).toBeUndefined();
  expect(listSessions(stores, '')).toEqual([]);

  startSession(stores, 'Firefox on Linux');
  expect(stores.sessions.list()).toHaveLength(1);
});

test('the list marks the current session and when each was last seen', () => {
  const stores = createStores();
  const phone = findSession(stores, startSession(stores, 'Chrome on Android'));
  const laptopToken = startSession(stores, 'Firefox on Linux');
  stores.clock.advance(60_000);
  const laptop = findSession(stores, laptopToken);

  expect(listSessions(stores, phone?.id ?? '')).toMatchObject([
    { device: 'Firefox on Linux', current: false, lastSeenAt: '2026-01-05T09:01:00.000Z' },
    { device: 'Chrome on Android', current: true, lastSeenAt: '2026-01-05T09:00:00.000Z' },
  ]);

  expect(revokeSession(stores.sessions, laptop?.id ?? '').ok).toBe(true);
  expect(findSession(stores, laptopToken)).toBeUndefined();
  expect(revokeSession(stores.sessions, laptop?.id ?? '').ok).toBe(false);
});

test('all sessions can be ended, or all but one', () => {
  const stores = createStores();
  const tokens = ['one', 'two', 'three'].map((device) => startSession(stores, device));
  const kept = findSession(stores, tokens[1]);
  endSessions(stores.sessions, kept?.id);
  expect(stores.sessions.list().map(({ device }) => device)).toEqual(['two']);
  endSessions(stores.sessions);
  expect(stores.sessions.list()).toEqual([]);
});
