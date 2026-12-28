import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestHub, type TestHub, testPassword } from './test-hub';

const script = fileURLToPath(new URL('./reset-password.ts', import.meta.url));
let hub: TestHub;

beforeEach(async () => {
  hub = await createTestHub();
});

afterEach(() => hub.close());

async function reset(dataFolder = join(hub.folder, 'data')) {
  const command = Bun.spawn([process.execPath, script], {
    env: { ...process.env, HUB_DATA_DIR: dataFolder },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const [output, problem] = await Promise.all([command.stdout.text(), command.stderr.text()]);
  return { code: await command.exited, output, problem };
}

test('a running hub takes the new password at once and ends every session', async () => {
  const session = await hub.setUp();
  const { code, output } = await reset();
  expect(code).toBe(0);
  const password = /New password: (\S+)/.exec(output)?.[1];

  expect((await hub.request('GET', '/api/sessions', { session })).status).toBe(401);
  const logIn = (body: unknown) => hub.request('POST', '/api/login', { body });
  expect((await logIn({ password: testPassword })).status).toBe(403);
  expect((await logIn({ password })).status).toBe(200);
});

test('without a password there is nothing to reset', async () => {
  const { code, problem } = await reset();
  expect(code).toBe(1);
  expect(problem).toContain('setup code');
});

test('a wrong data folder is named, and nothing is made there', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'eng-reset-'));
  const { code, problem } = await reset(folder);
  expect(code).toBe(1);
  expect(problem).toContain(folder);
  expect(await readdir(folder)).toEqual([]);
  await rm(folder, { recursive: true });
});
