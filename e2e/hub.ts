import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test as base } from '@playwright/test';

const main = fileURLToPath(new URL('../apps/hub/src/main.ts', import.meta.url));

interface Hub {
  url: string;
  stop: () => Promise<void>;
  /** Starts it again at the same address. */
  restart: () => Promise<void>;
}

/** Gives each test its own hub, serving the production build on a free port. */
export const test = base.extend<{ hub: Hub }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured first argument.
  hub: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), 'eng-e2e-'));
    let running = await startHub('0', folder);
    const { url } = running;
    await use({
      url,
      stop: () => stopHub(running.process),
      restart: async () => {
        running = await startHub(new URL(url).port, folder);
      },
    });
    await stopHub(running.process);
    await rm(folder, { recursive: true });
  },
  baseURL: async ({ hub }, use) => use(hub.url),
});

async function startHub(
  port: string,
  folder: string,
): Promise<{ url: string; process: ChildProcess }> {
  const hub = spawn('bun', [main], {
    env: {
      ...process.env,
      HUB_HOST: '127.0.0.1',
      HUB_PORT: port,
      HUB_DATA_DIR: join(folder, 'data'),
      HUB_KEY_FILE: join(folder, 'hub.key'),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  for await (const line of createInterface({ input: hub.stdout })) {
    const { msg, url } = JSON.parse(line);
    if (msg !== 'hub listening') throw new Error(`The hub did not start: ${line}`);
    // Keep reading, or a full pipe would block the hub.
    hub.stdout.resume();
    return { url, process: hub };
  }
  throw new Error('The hub stopped before it was listening');
}

async function stopHub(hub: ChildProcess): Promise<void> {
  if (hub.exitCode !== null || hub.signalCode !== null) return;
  hub.kill('SIGTERM');
  await once(hub, 'exit');
}
