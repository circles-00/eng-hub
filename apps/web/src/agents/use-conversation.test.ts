import { expect, test } from 'bun:test';
import { type ConversationItem, emptySessionDetails } from '@eng/contracts';
import { type Conversation, takeOutput } from './use-conversation';

const item = (id: string, text = id): ConversationItem => ({ id, kind: 'answer', text });
const ids = ({ items }: Conversation) => items?.map(({ id }) => id).join('');

test('a conversation is put together from its parts', () => {
  const empty: Conversation = {
    ...{ items: undefined, details: undefined, start: 0, unreadable: undefined },
    ...{ isLive: false, isAway: false },
  };
  const latest = takeOutput(empty, {
    type: 'items',
    start: 2,
    items: [item('c'), item('d')],
    replaces: 'all',
  });
  const older = takeOutput(latest, {
    type: 'items',
    start: 0,
    items: [item('a'), item('b')],
    replaces: 'older',
  });
  expect([ids(older), older.start]).toEqual(['abcd', 0]);
  const changed = takeOutput(older, {
    type: 'items',
    start: 3,
    items: [item('d', 'longer'), item('e')],
    replaces: 'end',
  });
  expect(ids(changed)).toBe('abcde');
  expect(changed.items?.[3]).toEqual(item('d', 'longer'));

  const withDetails = takeOutput(changed, {
    type: 'details',
    details: {
      ...emptySessionDetails,
      telemetry: { ...emptySessionDetails.telemetry, lastTurnMs: 4200 },
    },
  });
  expect(withDetails.details?.telemetry.lastTurnMs).toBe(4200);
  expect(ids(withDetails)).toBe('abcde');

  const away = takeOutput(withDetails, { type: 'waiting', isAway: true });
  expect([ids(away), away.isLive, away.details?.telemetry.lastTurnMs]).toEqual([
    'abcde',
    false,
    4200,
  ]);
  expect(takeOutput(empty, { type: 'waiting', isAway: true })).toMatchObject({
    items: undefined,
    isAway: true,
  });
  expect(takeOutput(empty, { type: 'waiting', isAway: false }).items).toEqual([]);
  const lost = takeOutput(changed, { type: 'unreadable', message: 'Not known' });
  expect([lost.items, lost.unreadable]).toEqual([undefined, 'Not known']);
});
