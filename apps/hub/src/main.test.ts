import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const main = fileURLToPath(new URL('./main.ts', import.meta.url));

type HubProcess = Bun.Subprocess<'ignore', 'pipe', 'inherit'>;
const started: HubProcess[] = [];
let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'eng-hub-main-'));
});

afterEach(async () => {
  for (const hub of started.splice(0)) {
    hub.kill('SIGKILL');
    await hub.exited;
  }
  await rm(folder, { recursive: true });
});

function startHub(environment: Record<string, string>): HubProcess {
  const hub = Bun.spawn([process.execPath, main], {
    env: {
      ...process.env,
      HUB_PORT: '0',
      HUB_DATA_DIR: join(folder, 'data'),
      HUB_KEY_FILE: join(folder, 'hub.key'),
      ...environment,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  started.push(hub);
  return hub;
}

async function* logLines(hub: HubProcess): AsyncGenerator<Record<string, unknown>> {
  let text = '';
  for await (const chunk of hub.stdout.pipeThrough(new TextDecoderStream())) {
    const lines = (text + chunk).split('\n');
    text = lines.pop() ?? '';
    for (const line of lines) yield JSON.parse(line);
  }
}

async function nextLog(logs: AsyncGenerator<Record<string, unknown>>) {
  const { value } = await logs.next();
  if (!value) throw new Error('the hub stopped without logging');
  return value;
}

test.each(['SIGTERM', 'SIGINT'] as const)(
  'serves on loopback, then %s stops it cleanly',
  async (signal) => {
    const hub = startHub({});
    const logs = logLines(hub);
    const listening = await nextLog(logs);
    expect(listening.msg).toBe('hub listening');
    expect(listening.url).toStartWith('http://127.0.0.1:');

    const response = await fetch(`${listening.url}/api/health`);
    expect(await response.json()).toEqual({ status: 'ok' });

    expect((await nextLog(logs)).setupCode).toMatch(/^[a-z0-9]{12}$/);
    hub.kill(signal);
    expect(await hub.exited).toBe(0);
    expect((await nextLog(logs)).msg).toBe('hub stopping');
    expect((await nextLog(logs)).msg).toBe('hub stopped');
  },
);

test('refuses to start with a wrong setting and names it', async () => {
  const hub = startHub({ HUB_PORT: 'abc' });
  const log = await nextLog(logLines(hub));
  expect(log).toMatchObject({ level: 'error', msg: 'invalid configuration' });
  expect(log.problems).toEqual([expect.stringContaining('HUB_PORT')]);
  expect(await hub.exited).toBe(1);
});

test('explains a port that is already taken', async () => {
  const listening = await nextLog(logLines(startHub({})));
  const second = startHub({ HUB_PORT: new URL(String(listening.url)).port });
  expect(await nextLog(logLines(second))).toMatchObject({
    level: 'error',
    msg: 'could not listen',
  });
  expect(await second.exited).toBe(1);
});

test('after set up it no longer offers a code, and its files are private', async () => {
  const hub = startHub({});
  const logs = logLines(hub);
  const url = String((await nextLog(logs)).url);
  const { setupCode } = await nextLog(logs);
  const response = await fetch(`${url}/api/setup`, {
    method: 'POST',
    headers: { origin: url },
    body: JSON.stringify({ code: setupCode, password: 'correct horse battery' }),
  });
  expect(response.status).toBe(200);
  hub.kill();
  await hub.exited;

  const again = startHub({});
  const logsAgain = logLines(again);
  expect((await nextLog(logsAgain)).msg).toBe('hub listening');
  again.kill();
  expect((await nextLog(logsAgain)).msg).toBe('hub stopping');

  for (const file of ['hub.key', 'data/hub.sqlite']) {
    expect((await stat(join(folder, file))).mode & 0o777).toBe(0o600);
  }
});

test('refuses to start with a key that other users can read', async () => {
  const keyFile = join(folder, 'hub.key');
  await Bun.write(keyFile, 'x', { mode: 0o644 });
  const hub = startHub({});
  expect(await nextLog(logLines(hub))).toMatchObject({
    msg: 'could not open the data',
    err: { message: expect.stringContaining(`chmod 600 ${keyFile}`) },
  });
  expect(await hub.exited).toBe(1);
});
