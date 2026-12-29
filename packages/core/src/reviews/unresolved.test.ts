import { expect, test } from 'bun:test';
import type { ForgeComment, ForgeCommit, ForgeThread } from '../ports/forge';
import { findHandled, findUnresolved, lastAnswerIn } from './unresolved';

const at = (hour: number) => `2026-01-05T${String(hour).padStart(2, '0')}:00:00.000Z`;

let written = 0;
const says = (hour: number, more: Partial<ForgeComment> = {}): ForgeComment => {
  written += 1;
  const url = `https://forge.example/${written}`;
  return {
    id: `n${written}`,
    author: 'ana',
    body: 'Why?',
    at: at(hour),
    url,
    mine: false,
    ...more,
  };
};
const thread = (comments: ForgeComment[], more: Partial<ForgeThread> = {}): ForgeThread => ({
  ...{ id: 't', place: { kind: 'change' }, outdated: false, resolved: false, comments },
  ...more,
});
const commit = (hour: number, subject = 'Sum prices', isMerge = false): ForgeCommit => ({
  ...{ subject, authoredAt: at(hour), isMerge },
});

const mine = { mine: true, author: 'sam' };
const cases: [string, ForgeThread, ForgeCommit[], number | null, boolean][] = [
  ['a comment and no commits', thread([says(9)]), [], null, true],
  ['a commit after it', thread([says(9)]), [commit(10)], null, false],
  ['a commit before it', thread([says(9)]), [commit(8)], null, true],
  ['a commit of the same moment', thread([says(9)]), [commit(9)], null, true],
  ['only a merge after it', thread([says(9)]), [commit(8), commit(10, 'Up', true)], null, true],
  ['a squashed merge after it', thread([says(9)]), [commit(10, "Merge branch 'main'")], null, true],
  ['only solved conflicts after it', thread([says(9)]), [commit(10, 'Fix conflicts')], null, true],
  [
    'a commit and then a merge',
    thread([says(9)]),
    [commit(10), commit(11, 'Up', true)],
    null,
    false,
  ],
  ['settled on the forge', thread([says(9)], { resolved: true }), [], null, false],
  ['only the user’s words', thread([says(9, mine)]), [], null, false],
  ['an answer in words only', thread([says(9), says(10, mine)]), [], null, true],
  ['nothing but a hidden mark', thread([says(9, { body: '<!-- bot -->\n ' })]), [], null, false],
  ['a new comment after the commit', thread([says(9), says(11)]), [commit(10)], null, true],
  ['marked as handled', thread([says(9)]), [], 9, false],
  ['a new comment after it was marked', thread([says(9), says(11)]), [], 9, true],
  ['the user’s own after it was marked', thread([says(9), says(11, mine)]), [], 9, false],
];

test.each(cases)('%s', (_, each, commits, handledAt, isUnresolved) => {
  const handled = handledAt === null ? undefined : { t: at(handledAt) };
  const found = findUnresolved({ threads: [each], answeredAt: lastAnswerIn(commits), handled });
  expect(found).toHaveLength(isUnresolved ? 1 : 0);
});

test('a thread counts once, with the last word of somebody else, and the newest thread is first', () => {
  const threads = [
    thread([says(9), says(10, { body: 'Still?' }), says(11, mine)], { id: 'a' }),
    thread([says(12)], { id: 'b' }),
  ];
  const found = findUnresolved({ threads, answeredAt: null, handled: undefined });
  expect(found.map(({ threadId, body }) => [threadId, body])).toEqual([
    ['b', 'Why?'],
    ['a', 'Still?'],
  ]);
  expect(findHandled({ threads, handled: { a: at(10), b: at(11) } })).toEqual(['a']);
});

test.each([
  ['fix: resolve merge conflicts with main', false],
  ['Fixed conflicts in src/total.ts', false],
  ['Fix merge conflicts: keep both retries', false],
  ['Merge pull request #4 from acme/base', false],
  ['Fix conflict dialog', true],
  ['Merge the two loops', true],
  ['Resolve the comments on refunds', true],
])('“%s” can answer a comment: %p', (subject, answers) => {
  expect(lastAnswerIn([commit(10, subject)])).toBe(answers ? at(10) : null);
});
