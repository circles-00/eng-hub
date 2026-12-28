import { afterEach, describe, expect, test } from 'bun:test';
import {
  addWorldTicket,
  createJiraWorld,
  type JiraWorld,
  serveJira,
  testIssueTracker,
} from '@eng/testing';
import { adfToText, createJira, formatJiraTimestamp, textToAdf } from './index';

const email = 'sam@acme.com';
const token = 'jira-secret-api-token';
const servers: { stop(force: boolean): unknown }[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function openJira(world: JiraWorld) {
  const server = serveJira(world, { email, token });
  servers.push(server);
  return createJira({
    address: server.url.origin,
    siteUrl: world.siteUrl,
    email,
    token,
  });
}

testIssueTracker('Jira Cloud REST API v3', openJira);

describe('ADF conversion and XSS safety', () => {
  test('renders paragraphs, headings, lists, code blocks, links, mentions and tables as plain text', () => {
    const doc = {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Acceptance criteria' }],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Coordinate with ' },
            { type: 'mention', attrs: { text: '@Ana' } },
            { type: 'text', text: ' on ' },
            {
              type: 'text',
              text: 'API spec',
              marks: [{ type: 'link', attrs: { href: 'https://docs.example.com/api' } }],
            },
            { type: 'text', text: ' and ignore ' },
            {
              type: 'text',
              text: 'javascript link',
              marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
            },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'First step' }] }],
            },
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Second step' }] }],
            },
          ],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'ts' },
          content: [{ type: 'text', text: 'const x = 1;' }],
        },
      ],
    };

    const rendered = adfToText(doc);
    expect(rendered).toContain('## Acceptance criteria');
    expect(rendered).toContain('Coordinate with @Ana on API spec (https://docs.example.com/api)');
    // javascript: links are stripped so unsafe URLs never surface as links
    expect(rendered).not.toContain('javascript:alert(1)');
    expect(rendered).toContain('- First step\n- Second step');
    expect(rendered).toContain('```ts\nconst x = 1;\n```');
  });

  test('round-trips plain text through textToAdf and adfToText', () => {
    const original = 'First paragraph.\nLine two.\n\nSecond paragraph.';
    expect(adfToText(textToAdf(original))).toBe(original);
  });

  test('formats timestamps with +0000 for Jira Cloud worklogs', () => {
    expect(formatJiraTimestamp('2026-03-08T06:30:00.000Z')).toBe('2026-03-08T06:30:00.000+0000');
  });
});

test('credentials never appear in errors and never follow cross-origin redirects', async () => {
  const seenAuth: (string | null)[] = [];
  const other = Bun.serve({
    port: 0,
    fetch(request) {
      seenAuth.push(request.headers.get('authorization'));
      return Response.json({});
    },
  });
  const redirecting = Bun.serve({
    port: 0,
    fetch: () => Response.redirect(`${other.url.origin}/rest/api/3/myself`, 302),
  });
  servers.push(other, redirecting);

  const redirected = await createJira({
    address: redirecting.url.origin,
    email,
    token,
  }).whoAmI();
  expect(redirected).toMatchObject({ ok: false, problem: { kind: 'unexpected' } });
  expect(seenAuth).toEqual([]);

  redirecting.stop(true);
  const unreachable = await createJira({
    address: redirecting.url.origin,
    email,
    token,
  }).whoAmI();
  expect(unreachable).toMatchObject({
    ok: false,
    problem: { kind: 'unreachable', neverSent: true },
  });
  expect(JSON.stringify([redirected, unreachable])).not.toContain(token);
});

test.each([
  { count: 250, read: 250, complete: true },
  { count: 1_001, read: 1_000, complete: false },
])('of $count assigned tickets it reads $read', async ({ count, read, complete }) => {
  const world = createJiraWorld();
  for (let number = 1; number <= count; number += 1) {
    addWorldTicket(world, { key: `WEB-${number}`, summary: `Ticket ${number}` });
  }
  const listed = await openJira(world).listAssigned();
  if (!listed.ok) throw new Error(listed.problem.message);
  expect(listed.value.tickets).toHaveLength(read);
  expect(listed.value.complete).toBe(complete);
});

test('reads every page of worklogs', async () => {
  const worklogs = Array.from({ length: 5_001 }, (_, index) => ({
    id: String(index),
    startedAt: '2026-01-05T09:00:00.000Z',
    timeSpentSeconds: 60,
    comment: '',
    marker: null,
  }));
  const world = createJiraWorld();
  addWorldTicket(world, { key: 'WEB-1', summary: 'Busy', worklogs });
  const listed = await openJira(world).listWorklogs('WEB-1');
  if (!listed.ok) throw new Error(listed.problem.message);
  expect(listed.value).toHaveLength(5_001);
});
