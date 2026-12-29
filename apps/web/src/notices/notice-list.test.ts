import { expect, test } from 'bun:test';
import type { Notice } from '@eng/contracts';
import { textOf, withEvent } from './notice-list';

const notice = (id: string, tag: string, kind: Notice['kind'] = 'agent_finished'): Notice => ({
  ...{ id, tag, kind, workspaceId: 'w', title: 'T', body: 'B', url: '/w/w/agents/a' },
});

test('a newer notice takes the place of the one before it, and an answered one goes', () => {
  const first = withEvent([], { type: 'notice', notice: notice('1', 'a', 'agent_needs_you') });
  const both = withEvent(first, { type: 'notice', notice: notice('2', 'b') });
  expect(both.map(({ id }) => id)).toEqual(['2', '1']);
  expect(withEvent(both, { type: 'settled', tag: 'a' }).map(({ id }) => id)).toEqual(['2']);
  // That it finished is still news.
  expect(withEvent(both, { type: 'settled', tag: 'b' })).toHaveLength(2);
  const finished = withEvent(both, { type: 'notice', notice: notice('3', 'a') });
  expect(finished.map(({ id }) => id)).toEqual(['3', '2']);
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
