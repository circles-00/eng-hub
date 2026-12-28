import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiErrorSchema, healthRoute } from '@eng/contracts';
import { createTestHub, type TestHub } from './test-hub';

const page = '<!doctype html><title>eng-system</title>';
let webRoot: string;
let hub: TestHub;
let app: TestHub['app'];
let session: string;

beforeAll(async () => {
  webRoot = await mkdtemp(join(tmpdir(), 'eng-hub-web-'));
  await Bun.write(join(webRoot, 'index.html'), page);
  await Bun.write(join(webRoot, 'assets/index-abc.js'), 'export {};');
  hub = await createTestHub({ webRoot });
  app = hub.app;
  session = await hub.setUp();
});

afterAll(async () => {
  await hub.close();
  await rm(webRoot, { recursive: true });
});

test('health answers what its contract says', async () => {
  const response = await app.request(healthRoute.path);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

test.each([
  ['GET', '/api'],
  ['GET', '/api/'],
  ['GET', '/api/nope'],
  ['GET', '/api/health/deeper'],
  ['POST', '/api/health'],
])('%s %s is a JSON 404', async (method, path) => {
  const response = await hub.request(method, path, { session });
  expect(response.status).toBe(404);
  expect(apiErrorSchema.parse(await response.json()).error.code).toBe('not_found');
});

test.each(['/', '/w/side-projects/today', '/files/src/main.ts'])(
  '%s gets the page, checked for a newer build each time',
  async (path) => {
    const response = await app.request(path);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toStartWith('text/html');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(await response.text()).toBe(page);
  },
);

test('assets are cached for good, and a missing one is not the page', async () => {
  const found = await app.request('/assets/index-abc.js');
  expect(found.status).toBe(200);
  expect(found.headers.get('cache-control')).toContain('immutable');

  const missing = await app.request('/assets/index-old.js');
  expect(missing.status).toBe(404);
  expect(missing.headers.get('cache-control')).toBeNull();
});

test('files outside the web build are not served', async () => {
  const response = await app.request('/..%2f..%2fetc%2fpasswd');
  expect(await response.text()).toBe(page);
});

test.each([
  ['a null byte', '%00'],
  ['a very long name', 'a'.repeat(5_000)],
  ['a very long path', 'a/'.repeat(2_500)],
])('an address with %s is an unknown page or asset, not an error', async (_label, path) => {
  const unknownPage = await app.request(`/${path}`);
  expect(unknownPage.status).toBe(200);
  expect(await unknownPage.text()).toBe(page);
  expect((await app.request(`/assets/${path}`)).status).toBe(404);
});

test('an unexpected error is logged, and its details stay out of the answer', async () => {
  const failing = await createTestHub({ webRoot });
  failing.app.post('/broken', () => {
    throw new Error('disk on fire');
  });

  const response = await failing.app.request('/broken?token=hunter2', { method: 'POST' });
  await failing.close();
  const lines = failing.logLines.filter((line) => JSON.parse(line).level === 50);

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: { code: 'internal', message: 'The hub failed to handle this request.' },
  });
  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0] ?? '')).toMatchObject({
    msg: 'request failed',
    method: 'POST',
    path: '/broken',
    err: { message: 'disk on fire', stack: expect.stringContaining('app.test.ts') },
  });
  expect(lines[0]).not.toContain('hunter2');
});

test('scripts can only come from the hub', async () => {
  const response = await app.request('/');
  expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
});

test('says so when the web app has not been built', async () => {
  const unbuilt = await createTestHub();
  const response = await unbuilt.app.request('/');
  await unbuilt.close();
  expect(response.status).toBe(503);
  expect(await response.text()).toContain('bun run build');
});
