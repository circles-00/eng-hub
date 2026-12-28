import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ExternalLink } from './link';

test.each(['https://example.com/pull/1', 'http://127.0.0.1:4000/mr/1', 'HTTPS://Example.com/x'])(
  'allows %s as an external link',
  (href) => {
    const html = renderToStaticMarkup(<ExternalLink href={href}>Open</ExternalLink>);
    expect(html).toContain('<a ');
    expect(html).toContain(`href="${href}"`);
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('target="_blank"');
  },
);

test.each([
  'javascript:alert(1)',
  '  javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
  'file:///etc/passwd',
  '/relative/path',
  '',
])('renders %s as plain text without a link', (href) => {
  const html = renderToStaticMarkup(<ExternalLink href={href}>Read comment</ExternalLink>);
  expect(html).not.toContain('<a');
  expect(html).not.toContain('href=');
  expect(html).toContain('Read comment');
});
