import { expect, test } from 'bun:test';
import { writeComments } from './write-comments';

const lines = { kind: 'lines', path: 'src/a.ts', side: 'new', start: 3, end: 5 } as const;

test('comments become one prompt that says where each belongs', () => {
  const prompt = writeComments([
    { place: lines, begunOn: undefined, text: ' Use the helper.\n' },
    { place: { kind: 'file', path: 'b.ts' }, begunOn: undefined, text: 'Remove it.' },
    { place: { kind: 'file', path: 'src/a.ts' }, begunOn: lines, text: 'Why?' },
  ]);
  expect(prompt).toBe(`I have 3 comments on your changes. Please work them in.

src/a.ts, lines 3 to 5:
Use the helper.

b.ts, whole file:
Remove it.

src/a.ts, lines 3 to 5, as it was before your latest edits:
Why?`);
});
