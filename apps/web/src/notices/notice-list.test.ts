import { expect, test } from 'bun:test';
import type { Notice } from '@eng/contracts';
import { type HeldNotice, putAway, textOf, withEvent } from './notice-list';

const notice = (id: string, tag: string, kind: Notice['kind'] = 'agent_finished'): Notice => ({
  ...{ id, tag, kind, workspaceId: 'w', title: 'T', body: 'B', url: '/w/w/agents/a' },
});

const asks = (id: string, tag: string, more: Partial<Notice> = {}): Notice => ({
  ...notice(id, tag, 'agent_needs_you'),
  ...more,
});
const hear = (held: readonly HeldNotice[], each: Notice, isNews = true) =>
  withEvent(held, { type: 'notice', notice: each, isNews });
const idsOf = (held: readonly HeldNotice[]) => held.map(({ id }) => id);

test('a newer notice takes the place of the one before it, and an answered one goes', () => {
  const both = hear(hear([], asks('1', 'a')), notice('2', 'b'));
  expect(idsOf(both)).toEqual(['2', '1']);
  expect(withEvent(both, { type: 'waiting', tags: ['a'] })).toBe(both);
  expect(idsOf(withEvent(both, { type: 'waiting', tags: [] }))).toEqual(['2']);
  expect(idsOf(hear(both, notice('3', 'a')))).toEqual(['3', '2']);
});

test('what the hub reminds of stays as it is, also when it was put away', () => {
  const held = hear(hear([], asks('1', 'a', { questionId: 'q1' })), notice('2', 'b'));
  expect(hear(held, asks('9', 'a', { questionId: 'q1' }), false)).toBe(held);
  const away = putAway(held, () => true);
  expect(away).toMatchObject([{ id: '1', isAway: true }]);
  expect(hear(away, asks('9', 'a', { questionId: 'q1' }), false)).toBe(away);
  // Another question, and the same one asked anew, are shown.
  expect(hear(away, asks('9', 'a', { questionId: 'q2' }), false)[0]?.isAway).toBeUndefined();
  expect(hear(away, asks('9', 'a', { questionId: 'q1' }))[0]?.isAway).toBeUndefined();
});

test('the answers that a push left out come with the same notice', () => {
  const actions = [{ action: 'answer:1', title: 'Yes' }];
  const pushed = hear([], asks('1', 'a'));
  const whole = hear(pushed, asks('1', 'a', { actions }));
  expect(whole).toMatchObject([{ id: '1', actions }]);
  expect(hear(whole, asks('1', 'a'))).toBe(whole);
});

test('a text that does not fit is cut and says so', () => {
  const asked = 'Bash command\n\n  bun test\n\nProceed?';
  expect(textOf({ body: asked })).toEqual({
    text: 'Bash command\n  bun test\nProceed?',
    isWhole: true,
  });
  expect(textOf({ body: 'x'.repeat(201) })).toEqual({
    text: `${'x'.repeat(90)}…`,
    isWhole: false,
  });
  expect(textOf({ body: '1\n2\n3\n4\n5\n6\nrm -rf /' })).toEqual({
    text: '1\n2\n3\n4\n5\n6…',
    isWhole: false,
  });
});
