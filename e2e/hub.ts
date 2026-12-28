import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type Page } from '@playwright/test';

const main = fileURLToPath(new URL('../apps/hub/src/main.ts', import.meta.url));
export const forgeHub = fileURLToPath(new URL('./forge-hub.ts', import.meta.url));
const galleryServer = fileURLToPath(new URL('./gallery-server.ts', import.meta.url));

interface Hub {
  url: string;
  /** Where a hub with fake surroundings takes commands. */
  control: () => string | undefined;
  setupCode: () => Promise<string>;
  /** What is in the hub's environment, for commands run beside it. */
  environment: Record<string, string>;
  stop: () => Promise<void>;
  /** Starts it again at the same address. */
  restart: () => Promise<void>;
}

/** Gives each test its own hub, serving the production build on a free port. */
export const test = base.extend<{ hub: Hub; script: string }>({
  script: [main, { option: true }],
  hub: async ({ script }, use) => {
    const folder = await mkdtemp(join(tmpdir(), 'eng-e2e-'));
    const ownData = {
      HUB_DATA_DIR: join(folder, 'data'),
      HUB_KEY_FILE: join(folder, 'hub.key'),
      // The hub works on its own computer too, and tests must not reach the real home folder.
      HOME: folder,
      // Nor look around on the network that this computer is on.
      HUB_LOCAL_NETWORK: 'off',
    };
    let running = await startHub('0', script, ownData);
    const { url } = running;
    await use({
      url,
      control: () => running.control,
      setupCode: () => running.setupCode,
      environment: ownData,
      stop: () => stopHub(running.process),
      restart: async () => {
        running = await startHub(new URL(url).port, script, ownData);
      },
    });
    await stopHub(running.process);
    await rm(folder, { recursive: true });
  },
  baseURL: async ({ hub }, use) => use(hub.url),
});

/** Serves the sample app, and fails if the browser reported any problem. */
export const galleryTest = base.extend<{ gallery: Page }, { galleryUrl: string }>({
  galleryUrl: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured first argument.
    async ({}, use) => {
      const { url, process } = await startHub('0', galleryServer);
      await use(url);
      await stopHub(process);
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ galleryUrl }, use) => use(galleryUrl),
  gallery: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') problems.push(message.text());
    });
    page.on('pageerror', (error) => problems.push(error.message));
    await use(page);
    expect(problems).toEqual([]);
  },
});

interface Started {
  url: string;
  control: string | undefined;
  process: ChildProcess;
  /** Logged while the hub has no password. */
  setupCode: Promise<string>;
}

async function startHub(
  port: string,
  script: string,
  environment: Record<string, string> = {},
): Promise<Started> {
  const hub = spawn('bun', [script], {
    env: { ...process.env, HUB_HOST: '127.0.0.1', HUB_PORT: port, ...environment },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const listening = Promise.withResolvers<string>();
  let control: string | undefined;
  const setupCode = Promise.withResolvers<string>();
  let problem = 'it logged no error';
  // Reading to the end also keeps a full pipe from blocking the hub.
  createInterface({ input: hub.stdout })
    .on('line', (line) => {
      const log = JSON.parse(line);
      control ??= log.control;
      if (log.msg === 'hub listening') listening.resolve(log.url);
      else if (log.setupCode) setupCode.resolve(log.setupCode);
      if (log.level === 'error') problem = line;
    })
    .on('close', () =>
      listening.reject(new Error(`The hub stopped before it was listening: ${problem}`)),
    );
  const url = await listening.promise;
  return { url, control, process: hub, setupCode: setupCode.promise };
}

async function stopHub(hub: ChildProcess): Promise<void> {
  if (hub.exitCode !== null || hub.signalCode !== null) return;
  hub.kill('SIGTERM');
  await once(hub, 'exit');
}
