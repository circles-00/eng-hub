import { afterEach, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const main = fileURLToPath(new URL('./main.ts', import.meta.url));

type HubProcess = Bun.Subprocess<'ignore', 'pipe', 'inherit'>;
const started: HubProcess[] = [];

afterEach(() => {
  for (const hub of started.splice(0)) hub.kill('SIGKILL');
});

function startHub(environment: Record<string, string>): HubProcess {
  const hub = Bun.spawn([process.execPath, main], {
    env: { ...process.env, HUB_PORT: '0', ...environment },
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
