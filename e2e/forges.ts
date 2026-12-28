import type { Page } from '@playwright/test';
import { test as appTest, openSection } from './app';
import type { Command } from './forge-hub';
import { forgeHub } from './hub';

type WithoutService<Each> = Each extends unknown ? Omit<Each, 'service'> : never;

export type Forge = (command: WithoutService<Command>) => Promise<unknown>;

interface Fixtures {
  github: Forge;
  gitlab: Forge;
  /** Calls the hub from the page, signed in as the user. */
  call: (method: string, path: string, body?: unknown) => Promise<Json>;
  /** Connects the workspace to both forges. */
  connected: { workspaceId: string; github: string; gitlab: string };
}

// biome-ignore lint/suspicious/noExplicitAny: whatever the hub answers. The tests only pick from it.
type Json = any;

export const test = appTest.extend<Fixtures>({
  script: forgeHub,
  github: async ({ hub }, use) => use(commander(hub.control(), 'github')),
  gitlab: async ({ hub }, use) => use(commander(hub.control(), 'gitlab')),
  call: async ({ app }, use) => use((method, path, body) => call(app.page, method, path, body)),
  connected: async ({ app, call }, use) => {
    const workspaceId = new URL(app.page.url()).pathname.split('/')[2] ?? '';
    const connect = async (service: string, label: string) => {
      const body = { service, label, token: 'test-token' };
      return (await call('POST', `/api/w/${workspaceId}/connections`, body)).id;
    };
    await use({
      workspaceId,
      github: await connect('github', 'Work GitHub'),
      gitlab: await connect('gitlab', 'Company GitLab'),
    });
  },
});

function commander(control: string | undefined, service: Command['service']): Forge {
  if (!control) throw new Error('This hub takes no commands');
  return async (command) => {
    const body = JSON.stringify({ service, ...command });
    const response = await fetch(control, { method: 'POST', body });
    if (!response.ok) throw new Error(await response.text());
    return response.json();
  };
}

/** The hub may have read its lists before the test was ready, and then not ask again for a minute. */
export async function openReviews(page: Page) {
  const workspaceId = new URL(page.url()).pathname.split('/')[2];
  const path = `/api/w/${workspaceId}/changes?refresh=now`;
  // The first can join a reading that began too early.
  await call(page, 'GET', path, undefined);
  await call(page, 'GET', path, undefined);
  await openSection(page, 'Reviews');
}

function call(page: Page, method: string, path: string, body: unknown): Promise<Json> {
  return page.evaluate(
    async (request) => {
      const response = await fetch(request.path, {
        method: request.method,
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      });
      if (!response.ok) throw new Error(`${request.path}: ${await response.text()}`);
      return response.json();
    },
    { method, path, body },
  );
}

export const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
