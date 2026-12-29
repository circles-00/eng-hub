import { expect, test } from 'bun:test';
import { isImagePath, previewOf, rememberPreview, splitPromptAttachments } from './attached-images';

test('recognizes image file paths regardless of case', () => {
  expect(isImagePath('/tmp/attachments/screenshot.PNG')).toBe(true);
  expect(isImagePath('/tmp/attachments/photo.webp')).toBe(true);
  expect(isImagePath('/tmp/attachments/report.pdf')).toBe(false);
});

test('splits Attached file lines from prompt body', () => {
  const result = splitPromptAttachments(
    'Please fix this layout\n\nAttached:\n/home/sam/pasted-image-1.png\n/home/sam/notes.txt',
  );
  expect(result).toEqual({
    body: 'Please fix this layout',
    attachments: ['/home/sam/pasted-image-1.png', '/home/sam/notes.txt'],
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
