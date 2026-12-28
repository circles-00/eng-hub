import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiErrorSchema, healthRoute } from '@eng/contracts';
import { createApp } from './app';
import { createLogger } from './logger';

const page = '<!doctype html><title>eng-system</title>';
const logger = createLogger('error');
let webRoot: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  webRoot = await mkdtemp(join(tmpdir(), 'eng-hub-web-'));
  await Bun.write(join(webRoot, 'index.html'), page);
  await Bun.write(join(webRoot, 'assets/index-abc.js'), 'export {};');
  app = createApp({ logger, webRoot });
});

afterAll(() => rm(webRoot, { recursive: true }));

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
  const response = await app.request(path, { method });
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

test('scripts can only come from the hub', async () => {
  const response = await app.request('/');
  expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
});

test('says so when the web app has not been built', async () => {
  const response = await createApp({ logger, webRoot: join(webRoot, 'missing') }).request('/');
  expect(response.status).toBe(503);
  expect(await response.text()).toContain('bun run build');
});
