import { afterEach, expect, spyOn, test } from 'bun:test';
import https from 'node:https';
import { PassThrough } from 'node:stream';
import { createCalendarFeeds, isPublicAddress } from './index';

const servers: Bun.Server<undefined>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function serve(answer: (request: Request) => Response) {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: answer });
  servers.push(server);
  return server.url.origin;
}

const read = (feeds: ReturnType<typeof createCalendarFeeds>, url: string) =>
  feeds.read({ url, headers: { Authorization: 'Basic secret' } });

test('knows which addresses are on the internet', () => {
  for (const address of ['8.8.8.8', '52.98.1.1', '2603:1026::1']) {
    expect([address, isPublicAddress(address)]).toEqual([address, true]);
  }
  for (const address of [
    ...['127.0.0.1', '0.0.0.0', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254'],
    ...['100.64.0.1', '100.127.255.254', '198.18.0.1', '224.0.0.1', '255.255.255.255'],
    ...['::1', '::', 'fe80::1', 'fc00::1', 'fd7a:115c:a1e0::1', 'ff02::1'],
    ...['::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::'],
    'not-an-address',
  ]) {
    expect([address, isPublicAddress(address)]).toEqual([address, false]);
  }
});

test('refuses local names, numbers and plain HTTP before it looks anything up', async () => {
  const feeds = createCalendarFeeds({
    resolve: () => {
      throw new Error('must not be looked up');
    },
  });
  for (const host of [
    ...['localhost', 'localhost.', 'a.localhost', 'nas', 'nas.', 'router.internal', 'pi.local.'],
    ...['127.0.0.1', '2130706433', '0x7f.1', '8.8.8.8', '[::1]', '[::ffff:127.0.0.1]'],
  ]) {
    const url = `https://${host}/a.ics`;
    expect([host, feeds.refusal(new URL(url))]).toEqual([host, expect.any(String)]);
    expect(await read(feeds, url)).toMatchObject({ ok: false });
  }
  expect(feeds.refusal(new URL('http://calendar.example.com/a.ics'))).toContain('HTTPS');
  expect(feeds.refusal(new URL('https://calendar.example.com/a.ics'))).toBeNull();
});

test('refuses a public name when any of its addresses is local', async () => {
  for (const address of ['127.0.0.1', '100.100.1.1', 'fd7a:115c:a1e0::1', '::ffff:10.0.0.1']) {
    const feeds = createCalendarFeeds({
      resolve: async () => [
        { address: '8.8.8.8', family: 4 },
        { address, family: address.includes(':') ? 6 : 4 },
      ],
    });
    expect(await read(feeds, 'https://rebind.example.com/a.ics')).toEqual({
      ok: false,
      message: expect.stringContaining('local network'),
    });
  }
});

test('looks a name up once and connects to that address, for the real host name', async () => {
  const hosts: (string | null)[] = [];
  const origin = serve((request) => {
    hosts.push(request.headers.get('host'));
    return new Response('BEGIN:VCALENDAR');
  });
  const lookups: string[] = [];
  const feeds = createCalendarFeeds({
    allowLocal: true,
    resolve: async (host) => {
      lookups.push(host);
      return [{ address: '127.0.0.1', family: 4 }];
    },
  });
  const { port } = new URL(origin);
  expect(await read(feeds, `http://calendar.example.com:${port}/a.ics`)).toEqual({
    ok: true,
    text: 'BEGIN:VCALENDAR',
  });
  expect(lookups).toEqual(['calendar.example.com']);
  expect(hosts).toEqual([`calendar.example.com:${port}`]);
});

test('follows a redirect without giving the password to another server', async () => {
  const seen: (string | null)[] = [];
  const second = serve((request) => {
    seen.push(request.headers.get('authorization'));
    return new Response('BEGIN:VCALENDAR');
  });
  const first = serve((request) => {
    seen.push(request.headers.get('authorization'));
    return Response.redirect(`${second}/b.ics`);
  });
  const feeds = createCalendarFeeds({ allowLocal: true });
  expect(await read(feeds, `${first}/a.ics`)).toMatchObject({ ok: true });
  expect(seen).toEqual(['Basic secret', null]);
});

test('refuses to be redirected from the internet to a local address', async () => {
  const answers = [
    ...['http://127.0.0.1:4400/', 'https://127.0.0.1/', 'https://[::1]/', 'https://nas.local/'],
    ...['http://calendar.example.com/b.ics', 'https://inside.example.com/b.ics'],
  ];
  for (const location of answers) {
    const asked: string[] = [];
    // The hub can only reach a server on the internet over HTTPS, so its first answer is made up.
    const get = spyOn(https, 'get').mockImplementation(((
      url: URL,
      _: object,
      answer: (response: object) => void,
    ) => {
      asked.push(url.href);
      const headers = { location };
      queueMicrotask(() => answer(Object.assign(new PassThrough(), { statusCode: 302, headers })));
      return new PassThrough();
    }) as unknown as typeof https.get);
    const feeds = createCalendarFeeds({
      resolve: async (host) => [
        { address: host.startsWith('inside') ? '192.168.1.5' : '8.8.8.8', family: 4 },
      ],
    });
    const result = await read(feeds, 'https://calendar.example.com/a.ics');
    get.mockRestore();
    expect([location, result]).toEqual([location, { ok: false, message: expect.any(String) }]);
    expect(result).toMatchObject({
      message: expect.stringMatching(/local network|must use HTTPS/),
    });
    expect(asked).toEqual(['https://calendar.example.com/a.ics']);
  }
});

test('gives up on endless redirects, large feeds and errors', async () => {
  const feeds = createCalendarFeeds({ allowLocal: true });
  const loop = serve(() => new Response(null, { status: 302, headers: { location: '/again' } }));
  expect(await read(feeds, loop)).toMatchObject({ message: expect.stringContaining('too often') });
  const large = serve(() => new Response('x'.repeat(5_000_001)));
  expect(await read(feeds, large)).toMatchObject({ message: expect.stringContaining('5 MB') });
  const closed = serve(() => new Response('no', { status: 403 }));
  expect(await read(feeds, closed)).toMatchObject({ message: expect.stringContaining('403') });
  expect(await read(feeds, 'http://127.0.0.1:1/')).toMatchObject({
    message: 'Could not reach the calendar server.',
  });
});
