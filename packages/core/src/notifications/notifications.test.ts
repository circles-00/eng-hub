import { expect, test } from 'bun:test';
import {
  createFakeClock,
  createFakeNotificationStore,
  createFakeNotifier,
  createFakeOpenPages,
} from '@eng/testing';
import {
  createNotificationDispatcher,
  defaultNotificationSettings,
  isInQuietHours,
  readWorkspaceNotificationSettings,
  saveWorkspaceNotificationSettings,
  setAgentMuted,
  shouldNotify,
} from './notifications';

test('notifications are off by default per workspace', async () => {
  const store = createFakeNotificationStore();
  const notifier = createFakeNotifier();
  const dispatcher = createNotificationDispatcher({
    store,
    notifier: notifier.notifier,
    pages: createFakeOpenPages().pages,
    clock: createFakeClock('2026-01-10T12:00:00.000Z'),
    onError: () => {},
  });

  expect(readWorkspaceNotificationSettings(store, 'work')).toEqual(defaultNotificationSettings());
  const sent = await dispatcher.dispatch({
    workspaceId: 'work',
    kind: 'agent_needs_you',
    title: 'Agent needs you',
    body: 'Approve edit?',
    url: '/w/work/agents/a1',
    tag: 'agent-a1',
    agentId: 'a1',
  });
  expect(sent).toBe(false);
  expect(notifier.sent).toHaveLength(0);
});

test('sends when enabled and respects overnight and same-day quiet hours', () => {
  const overnight = { enabled: true, start: '22:00', end: '08:00', timeZone: 'UTC' };
  expect(isInQuietHours(overnight, new Date('2026-01-10T23:30:00.000Z'))).toBe(true);
  expect(isInQuietHours(overnight, new Date('2026-01-10T07:59:00.000Z'))).toBe(true);
  expect(isInQuietHours(overnight, new Date('2026-01-10T08:00:00.000Z'))).toBe(false);
  expect(isInQuietHours(overnight, new Date('2026-01-10T14:00:00.000Z'))).toBe(false);

  const sameDay = { enabled: true, start: '13:00', end: '14:30', timeZone: 'America/New_York' };
  // 18:30 UTC is 13:30 EST (inside quiet hours)
  expect(isInQuietHours(sameDay, new Date('2026-01-10T18:30:00.000Z'))).toBe(true);
  // 20:00 UTC is 15:00 EST (outside quiet hours)
  expect(isInQuietHours(sameDay, new Date('2026-01-10T20:00:00.000Z'))).toBe(false);
});

test('per-agent mute suppresses notifications only for the muted agent', async () => {
  const store = createFakeNotificationStore();
  const notifier = createFakeNotifier();
  saveWorkspaceNotificationSettings(store, 'work', {
    enabled: true,
    quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: 'UTC' },
  });
  setAgentMuted(store, 'work', 'a1', true);

  const dispatcher = createNotificationDispatcher({
    store,
    notifier: notifier.notifier,
    pages: createFakeOpenPages().pages,
    clock: createFakeClock('2026-01-10T12:00:00.000Z'),
    onError: () => {},
  });

  expect(
    await dispatcher.dispatch({
      workspaceId: 'work',
      kind: 'agent_finished',
      title: 'Muted agent finished',
      body: 'Done',
      url: '/w/work/agents/a1',
      tag: 'agent-a1',
      agentId: 'a1',
    }),
  ).toBe(false);

  expect(
    await dispatcher.dispatch({
      workspaceId: 'work',
      kind: 'agent_finished',
      title: 'Other agent finished',
      body: 'Done',
      url: '/w/work/agents/a2',
      tag: 'agent-a2',
      agentId: 'a2',
    }),
  ).toBe(true);
  expect(notifier.sent).toHaveLength(1);
  expect(notifier.sent[0]?.url).toBe('/w/work/agents/a2');

  // Unmuting restores delivery.
  setAgentMuted(store, 'work', 'a1', false);
  expect(
    shouldNotify(
      readWorkspaceNotificationSettings(store, 'work'),
      { agentId: 'a1' },
      new Date('2026-01-10T12:00:00.000Z'),
    ),
  ).toBe(true);
});

test('an open page is told the same as the devices, unless it shows it already', async () => {
  const store = createFakeNotificationStore();
  const notifier = createFakeNotifier();
  const page = createFakeOpenPages('/w/work/reviews/c1');
  const { dispatch } = createNotificationDispatcher({
    store,
    notifier: notifier.notifier,
    pages: page.pages,
    clock: createFakeClock('2026-01-10T12:00:00.000Z'),
    onError: () => {},
  });
  const finished = (changeId: string) =>
    dispatch({
      workspaceId: 'work',
      kind: 'review_finished',
      title: 'AI review finished',
      body: 'Two findings',
      url: `/w/work/reviews/${changeId}`,
      tag: `review-${changeId}`,
    });

  expect(await finished('c2')).toBe(false);
  expect(page.told).toEqual([]);

  saveWorkspaceNotificationSettings(store, 'work', {
    ...defaultNotificationSettings(),
    enabled: true,
  });
  expect(await finished('c1')).toBe(false);
  expect(await finished('c2')).toBe(true);
  expect(page.told).toHaveLength(1);
  expect(notifier.sent).toEqual(page.told);
  expect(page.told[0]?.id).toBeTruthy();
});
