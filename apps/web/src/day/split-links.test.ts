import { expect, test } from 'bun:test';
import { splitLinks } from './split-links';

const linksIn = (text: string) =>
  splitLinks(text)
    .filter(({ isLink }) => isLink)
    .map((part) => part.text);

test.each([
  ['See https://example.com/a.', ['https://example.com/a']],
  ['The spec (https://docs.example.com/api), please', ['https://docs.example.com/api']],
  ['https://en.wikipedia.org/wiki/Bun_(food)', ['https://en.wikipedia.org/wiki/Bun_(food)']],
  [
    'http://a.example?x=1&y=2 and HTTPS://b.example',
    ['http://a.example?x=1&y=2', 'HTTPS://b.example'],
  ],
  ['javascript:alert(1) data:text/html,x ftp://a.example', []],
  ['nothing here', []],
])('finds the links in %s', (text, links) => {
  expect(linksIn(text)).toEqual(links);
  expect(
    splitLinks(text)
      .map((part) => part.text)
      .join(''),
  ).toBe(text);
});
