import { expect, test } from 'bun:test';
import {
  expandInlineAttachments,
  isImagePath,
  parsePromptSegments,
  previewOf,
  rememberPreview,
  splitPromptAttachments,
} from './attached-images';

test('recognizes image file paths regardless of case', () => {
  expect(isImagePath('/tmp/attachments/screenshot.PNG')).toBe(true);
  expect(isImagePath('/tmp/attachments/photo.webp')).toBe(true);
  expect(isImagePath('/tmp/attachments/report.pdf')).toBe(false);
});

test('expands inline [Image #N] tokens at their exact position in the prompt', () => {
  const expanded = expandInlineAttachments('Compare [Image #1] with [Image #2] please', [
    '/home/sam/first.png',
    '/home/sam/second.png',
    '/home/sam/notes.txt',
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

test('handles attachment-only prompts and remembers previews by path and name', () => {
  expect(splitPromptAttachments('Attached:\n/home/sam/shot.png')).toEqual({
    body: '',
    attachments: ['/home/sam/shot.png'],
  });
  rememberPreview('/home/sam/shot.png', 'data:image/png;base64,AAAA');
  expect(previewOf('/home/sam/shot.png')).toBe('data:image/png;base64,AAAA');
  expect(previewOf('shot.png')).toBe('data:image/png;base64,AAAA');
});
