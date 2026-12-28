import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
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

async function reset({ dataFolder = join(hub.folder, 'data'), flags = [] as string[] } = {}) {
  const command = Bun.spawn([process.execPath, script, ...flags], {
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

test('a login that was checked before the reset starts no session after it', async () => {
  await hub.setUp();
  const { verify } = Bun.password;
  const check = spyOn(Bun.password, 'verify').mockImplementationOnce(async (...input) => {
    const right = await verify(...input);
    expect((await reset()).code).toBe(0);
    return right;
  });
  const late = await hub.request('POST', '/api/login', { body: { password: testPassword } });
  check.mockRestore();
  expect(late.status).toBe(409);
  expect(hub.storage.login.sessions.list()).toEqual([]);
});

test('passkeys are listed and kept, or removed when asked to', async () => {
  await hub.setUp();
  hub.storage.login.passkeys.add({
    id: 'credential-id',
    name: 'Safari on iPhone',
    host: 'hub.example.ts.net',
    publicKey: new Uint8Array([1]),
    counter: 0,
    createdAt: '2026-01-05T09:00:00.000Z',
    lastUsedAt: null,
  });
  const kept = await reset();
  expect(kept.output).toContain('Safari on iPhone, for hub.example.ts.net, added 2026-01-05');
  expect(kept.output).toContain('can still sign in');
  expect(kept.output).toContain('--remove-passkeys');
  expect(hub.storage.login.passkeys.list()).toHaveLength(1);

  const { output } = await reset({ flags: ['--remove-passkeys'] });
  expect(output).toContain('Removed 1 passkey');
  expect(hub.storage.login.passkeys.list()).toEqual([]);
});

test('an unknown flag changes nothing', async () => {
  await hub.setUp();
  const { code, problem } = await reset({ flags: ['--remove-passkey'] });
  expect(code).toBe(1);
  expect(problem).toContain('--remove-passkeys');
  expect(hub.storage.login.sessions.list()).toHaveLength(1);
});

test('without a password there is nothing to reset', async () => {
  const { code, problem } = await reset();
  expect(code).toBe(1);
  expect(problem).toContain('setup code');
});

test('a wrong data folder is named, and nothing is made there', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'eng-reset-'));
  const { code, problem } = await reset({ dataFolder: folder });
  expect(code).toBe(1);
  expect(problem).toContain(folder);
  expect(await readdir(folder)).toEqual([]);
  await rm(folder, { recursive: true });
});
