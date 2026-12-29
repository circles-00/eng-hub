import { expect, test } from 'bun:test';
import { cleanMarkdown } from './markdown-text';

test('strips HTML bot marker comments while keeping prose and code intact', () => {
  const input = [
    '<!-- pip-audit-report -->',
    'Security Scan passed :white_check_mark:',
    '',
    'Inline `<!-- kept -->` and `:warning:` stay literal.',
    '',
    '```html',
    '<!-- fenced comment -->',
    ':rocket:',
    '```',
  ].join('\n');

  expect(cleanMarkdown(input)).toBe(
    [
      'Security Scan passed ✅',
      '',
      'Inline `<!-- kept -->` and `:warning:` stay literal.',
      '',
      '```html',
      '<!-- fenced comment -->',
      ':rocket:',
      '```',
    ].join('\n'),
  );
});

test('leaves unknown shortcodes unchanged', () => {
  expect(cleanMarkdown('Status: :unknown_code: and :warning:')).toBe(
    'Status: :unknown_code: and ⚠️',
  );
});
