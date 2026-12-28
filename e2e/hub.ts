import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type Page } from '@playwright/test';

const main = fileURLToPath(new URL('../apps/hub/src/main.ts', import.meta.url));
const galleryServer = fileURLToPath(new URL('./gallery-server.ts', import.meta.url));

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
    let running = await startHub('0');
    const { url } = running;
    await use({
      url,
      stop: () => stopHub(running.process),
      restart: async () => {
        running = await startHub(new URL(url).port);
      },
    });
    await stopHub(running.process);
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

async function startHub(
  port: string,
  script = main,
): Promise<{ url: string; process: ChildProcess }> {
  const hub = spawn('bun', [script], {
    env: { ...process.env, HUB_HOST: '127.0.0.1', HUB_PORT: port },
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
