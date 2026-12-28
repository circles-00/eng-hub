import { afterEach, beforeEach, expect, test } from 'bun:test';
import { listSessionsRoute, loginStatusRoute } from '@eng/contracts';
import { createFakeClock } from '@eng/testing';
import {
  createTestHub,
  messageFrom,
  readAs,
  sessionFrom,
  type TestHub,
  testPassword,
} from '../test-hub';

let hub: TestHub;
const clock = createFakeClock();

beforeEach(async () => {
  hub = await createTestHub({ clock });
});

afterEach(() => hub.close());

const logIn = (password: string) => hub.request('POST', '/api/login', { body: { password } });

async function loginState(session?: string) {
  const response = await hub.request('GET', '/api/login', { session });
  return (await readAs(loginStatusRoute, response)).state;
}

const openRoutes = [
  'GET /api/health',
  'GET /api/login',
  'POST /api/login',
  'POST /api/login/passkey',
  'POST /api/login/passkey/options',
  'POST /api/setup',
];

test('every other route needs a session', async () => {
  await hub.setUp();
  const isMiddleware = ({ method }: { method: string }) => method === 'ALL';
  const wildcards = hub.app.routes.filter(isMiddleware).map(({ path }) => path);
  expect([...new Set(wildcards)].sort()).toEqual(['/*', '/api/*', '/api/w/:workspaceId/*']);
  const files = hub.app.routes.filter(({ path }) => !path.startsWith('/api/'));
  expect(new Set(files.map(({ method, path }) => `${method} ${path}`))).toEqual(
    new Set(['ALL /*', 'GET /assets/*', 'GET /*']),
  );

  const routes = hub.app.routes.filter(
    (route) => route.path.startsWith('/api/') && !isMiddleware(route),
  );
  expect(routes.length).toBeGreaterThan(15);
  const open: string[] = [];
  for (const { method, path } of routes) {
    const address = path.replaceAll(/:\w+/g, 'x');
    const responses = await Promise.all([
      hub.request(method, address),
      hub.request(method, address, { session: 'a-guess' }),
    ]);
    if (responses.some(({ status }) => status !== 401)) open.push(`${method} ${path}`);
  }
  expect(open.sort()).toEqual(openRoutes);
});

test('from set up to signing out', async () => {
  expect(await loginState()).toBe('needs_setup');
  const session = await hub.setUp();
  expect(await loginState()).toBe('signed_out');
  expect(await loginState(session)).toBe('signed_in');

  expect((await hub.request('POST', '/api/logout', { session })).status).toBe(200);
  expect(await loginState(session)).toBe('signed_out');
  expect((await hub.request('GET', '/api/sessions', { session })).status).toBe(401);
});

test('the cookie is out of reach of scripts, other sites and plain connections', async () => {
  await hub.setUp();
  const cookie = (await logIn(testPassword)).headers.get('set-cookie') ?? '';
  expect(cookie).toStartWith('__Host-eng-session=');
  for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) {
    expect(cookie).toContain(attribute);
  }
  expect(cookie).not.toContain('Domain');
});

test('wrong passwords are refused, then limited', async () => {
  await hub.setUp();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await logIn('wrong password');
    expect(response.status).toBe(403);
    expect(response.headers.get('set-cookie')).toBeNull();
  }
  expect((await logIn(testPassword)).status).toBe(429);
  clock.advance(30_000);
  expect((await logIn(testPassword)).status).toBe(200);
});

test('a weak password is refused without being repeated', async () => {
  const response = await hub.request('POST', '/api/setup', {
    body: { code: 'the-code', password: 'hunter2' },
  });
  expect(response.status).toBe(400);
  expect(await response.text()).not.toContain('hunter2');
  expect(await loginState()).toBe('needs_setup');
});

test('a session can be ended from another one', async () => {
  const first = await hub.setUp();
  const second = sessionFrom(await logIn(testPassword));
  const listed = await hub.request('GET', '/api/sessions', { session: first });
  const { sessions } = await readAs(listSessionsRoute, listed);
  expect(sessions).toHaveLength(2);
  const other = sessions.find(({ current }) => !current);

  const path = `/api/sessions/${other?.id}`;
  expect((await hub.request('DELETE', path, { session: first })).status).toBe(200);
  expect(await loginState(second)).toBe('signed_out');
  expect(await loginState(first)).toBe('signed_in');
  expect((await hub.request('DELETE', path, { session: first })).status).toBe(404);
});

test('changing the password signs every other device out', async () => {
  const session = await hub.setUp();
  const other = sessionFrom(await logIn(testPassword));
  const body = { current: testPassword, password: 'a new long password' };
  expect((await hub.request('POST', '/api/password', { session, body })).status).toBe(200);
  expect(await loginState(session)).toBe('signed_in');
  expect(await loginState(other)).toBe('signed_out');
  expect((await logIn(testPassword)).status).toBe(403);
  expect((await logIn(body.password)).status).toBe(200);
});

test.each([
  ['another site', 'https://evil.example'],
  ['another port', 'http://localhost:3000'],
  ['a sandboxed page', 'null'],
])('a change asked for by %s is refused', async (_label, origin) => {
  const session = await hub.setUp();
  const body = { name: 'Acme', colour: 'teal' };
  const response = await hub.request('POST', '/api/workspaces', { session, origin, body });
  expect(response.status).toBe(403);
  expect(hub.storage.workspaces.list()).toEqual([]);
});

test('a change without an origin, or for a name that only points here, is refused', async () => {
  const send = (headers: Record<string, string>) =>
    hub.app.request('/api/login', { method: 'POST', headers });
  expect((await send({ host: 'localhost' })).status).toBe(403);
  const rebound = { host: 'evil.example', origin: 'http://evil.example' };
  expect((await send(rebound)).status).toBe(403);
});

test('the public address is accepted once it is configured', async () => {
  const origin = 'https://hub.example.ts.net';
  const request = { origin, body: { code: 'the-code', password: testPassword } };
  expect((await hub.request('POST', '/api/setup', request)).status).toBe(403);
  const published = await createTestHub({ publicOrigin: origin });
  expect((await published.request('POST', '/api/setup', request)).status).toBe(200);
  await published.close();
});

test('an oversized request is refused', async () => {
  const response = await logIn('x'.repeat(300_000));
  expect(response.status).toBe(400);
  expect(await messageFrom(response)).toContain('too much data');
});

test('nothing secret reaches the log', async () => {
  const session = await hub.setUp();
  await logIn('wrong password');
  const log = hub.logLines.join('');
  expect(log).toContain('/api/login');
  for (const secret of [testPassword, 'wrong password', 'the-code', session]) {
    expect(log).not.toContain(secret);
  }
});
