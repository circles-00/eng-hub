import { afterEach, beforeEach, expect, test } from 'bun:test';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pino from 'pino';
import { internalError } from './internal-error';
import { serve } from './serve';
import { createTestHub } from './test-hub';

let folder: string;
let server: ReturnType<typeof serve>;
let lines: string[];
const logger = pino({}, { write: (line) => lines.push(line) });

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'eng-hub-serve-'));
  lines = [];
});

afterEach(async () => {
  await server.stop(true);
  await rm(folder, { recursive: true });
});

function start(fetch: Parameters<typeof serve>[0]['fetch']) {
  server = serve({ host: '127.0.0.1', port: 0, logger, fetch });
}

async function expectLoggedInternalError(path: string, cause: string) {
  const response = await fetch(new URL(path, server.url));
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual(internalError);
  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0] ?? '')).toMatchObject({
    level: 50,
    err: { message: expect.stringContaining(cause) },
  });
}

test.each(['/index.html', '/assets/index-abc.js'])(
  'an unreadable %s is a logged failure',
  async (path) => {
    await Bun.write(join(folder, path), 'content');
    await chmod(join(folder, path), 0o000);
    const hub = await createTestHub({ webRoot: folder });
    start(hub.app.fetch);
    await expectLoggedInternalError(path, 'EACCES');
    await hub.close();
  },
);

test('HEAD tells the length that GET has', async () => {
  await Bun.write(join(folder, 'index.html'), 'A page, with \u00e9');
  const hub = await createTestHub({ webRoot: folder });
  start(hub.app.fetch);
  for (const path of ['/', '/api/health', '/api/nothing']) {
    const got = await fetch(new URL(path, server.url));
    const told = await fetch(new URL(path, server.url), { method: 'HEAD' });
    expect(told.status).toBe(got.status);
    expect(told.headers.get('content-type')).toBe(got.headers.get('content-type'));
    const length = (await got.arrayBuffer()).byteLength;
    expect(told.headers.get('content-length')).toBe(String(length));
    expect((await told.arrayBuffer()).byteLength).toBe(0);
  }
  await hub.close();
});

test('a body that fails while it is being sent is a logged failure', async () => {
  start(() => new Response(Bun.file(folder)));
  await expectLoggedInternalError('/', 'Cannot stream a directory');
});

test('a failure outside the app is a logged failure', async () => {
  start(() => {
    throw new Error('disk on fire');
  });
  await expectLoggedInternalError('/', 'disk on fire');
});

test('serves HTTPS when a TLS certificate and key are configured', async () => {
  const cert = join(folder, 'tls.crt');
  const key = join(folder, 'tls.key');
  const gen = Bun.spawnSync([
    'openssl',
    'req',
    '-x509',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:prime256v1',
    '-keyout',
    key,
    '-out',
    cert,
    '-days',
    '1',
    '-nodes',
    '-subj',
    '/CN=localhost',
  ]);
  expect(gen.exitCode).toBe(0);
  server = serve({
    host: '127.0.0.1',
    port: 0,
    tls: { cert, key },
    logger,
    fetch: () => Response.json({ status: 'ok' }),
  });
  expect(server.url.protocol).toBe('https:');
  const response = await fetch(new URL('/api/health', server.url), {
    tls: { rejectUnauthorized: false },
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});
