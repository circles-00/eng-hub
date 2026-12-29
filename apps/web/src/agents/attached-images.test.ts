import { expect, test } from 'bun:test';
import {
  addTokens,
  expandInlineAttachments,
  isImagePath,
  parsePromptSegments,
  readAttached,
  removeToken,
  splitPromptAttachments,
  tokensAfter,
  writeAttached,
} from './attached-images';

test('recognizes image file paths regardless of case', () => {
  expect(isImagePath('/tmp/attachments/screenshot.PNG')).toBe(true);
  expect(isImagePath('/tmp/attachments/photo.webp')).toBe(true);
  expect(isImagePath('/tmp/attachments/report.pdf')).toBe(false);
  // It could hold a script, so it is never shown.
  expect(isImagePath('/tmp/attachments/drawing.svg')).toBe(false);
});

test('expands inline [Image #N] tokens at their exact position in the prompt', () => {
  const expanded = expandInlineAttachments('Compare [Image #1] with [Image #2] please', [
    { number: 1, path: '/home/sam/first.png' },
    { number: 2, path: '/home/sam/second.png' },
    { number: null, path: '/home/sam/notes.txt' },
  ]);
  expect(expanded).toBe(
    'Compare [Image #1: /home/sam/first.png] with [Image #2: /home/sam/second.png] please\n\nAttached:\n/home/sam/notes.txt',
  );
});

test('parses inline image tokens back into clickable segments', () => {
  const parsed = parsePromptSegments(
    'Look at [Image #1: /home/sam/first.png] here\n\nAttached:\n/home/sam/notes.txt',
  );
  expect(parsed).toEqual({
    segments: [
      { kind: 'text', value: 'Look at ' },
      { kind: 'image', label: 'Image #1', path: '/home/sam/first.png' },
      { kind: 'text', value: ' here' },
    ],
    attachments: ['/home/sam/notes.txt'],
  });
});

test('handles attachment-only prompts', () => {
  expect(splitPromptAttachments('Attached:\n/home/sam/shot.png')).toEqual({
    body: '',
    attachments: ['/home/sam/shot.png'],
  });
});

test('a token keeps its picture when others are left out', () => {
  const files = [
    { number: 2, path: '/files/b.png' },
    { number: 3, path: '/files/c.png' },
  ];
  expect(expandInlineAttachments('[Image #3] or [Image #2]', files)).toBe(
    '[Image #3: /files/c.png] or [Image #2: /files/b.png]',
  );
  const kept = [...files, { number: null, path: '/files/2 notes.txt' }];
  expect(readAttached(writeAttached(kept))).toEqual(kept);
  // As an earlier version kept them.
  expect(readAttached('/files/notes.txt\n/files/b.png')).toEqual([
    { number: null, path: '/files/notes.txt' },
    { number: 2, path: '/files/b.png' },
  ]);
});

test('a token never splits a word, and goes without taking other text along', () => {
  const at = (text: string, from: number, to = from) => {
    const added = addTokens(text, { from, to }, [1, 2]);
    return `${added.text.slice(0, added.caret)}|${added.text.slice(added.caret)}`;
  };
  expect(at('', 0)).toBe('[Image #1] [Image #2] |');
  expect(at('word', 4)).toBe('word [Image #1] [Image #2] |');
  expect(at('one word more', 6)).toBe('one word [Image #1] [Image #2] |more');
  expect(at('one word', 4)).toBe('one [Image #1] [Image #2] |word');
  expect(at('one this two', 4, 8)).toBe('one [Image #1] [Image #2] |two');
  expect(removeToken('  a [Image #1]  b ', 1).text).toBe('  a  b ');
  expect(removeToken('a [Image #12]', 1).text).toBe('a [Image #12]');
  expect(tokensAfter('see [Image #1] and [Image #2]', 1)).toBe('[Image #2] ');
});
