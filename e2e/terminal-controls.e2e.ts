import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test as appTest, expectAccessible } from './app';
import type { Command } from './terminal-controls-hub';

interface Fixtures {
  /** Asks the session itself, past the hub. */
  runner: (command: Command) => Promise<unknown>;
  agent: { workspaceId: string; machineId: string; agentId: string; folder: string };
}

const test = appTest.extend<Fixtures>({
  script: fileURLToPath(new URL('./terminal-controls-hub.ts', import.meta.url)),
  runner: async ({ hub }, use) =>
    use(async (command) => {
      const body = JSON.stringify(command);
      const response = await fetch(hub.control() ?? '', { method: 'POST', body });
      return response.json();
    }),
  agent: async ({ app: { page }, runner }, use) => {
    const workspaceId = new URL(page.url()).pathname.split('/')[2] ?? '';
    const inside = `/api/w/${workspaceId}`;
    const folder = String(await runner({ do: 'project', workspaceId }));
    const { devices } = await call(page, 'GET', `${inside}/devices?search=no`);
    const device = devices.find((each: { isHub: boolean }) => each.isHub).name;
    const machine = await call(page, 'POST', `${inside}/machines`, { device, login: null });
    const checkout = `${inside}/projects/storefront/checkouts/${machine.id}`;
    await call(page, 'PUT', checkout, { folder });
    const { id: agentId } = await call(page, 'POST', `${inside}/agents`, {
      source: { kind: 'project', projectId: 'storefront' },
      ...{ projectId: 'storefront', machineId: machine.id, worktree: false },
      ...{ tool: 'claude', model: null, permissions: 'manual', prompt: 'Retry failed refunds' },
    });
    await page.goto(`/w/${workspaceId}/agents/${agentId}`);
    await use({ workspaceId, machineId: machine.id, agentId, folder });
  },
});

// biome-ignore lint/suspicious/noExplicitAny: whatever the hub answers. The tests only pick from it.
function call(page: Page, method: string, path: string, body?: unknown): Promise<any> {
  return page.evaluate(
    async ([method, path, body]) => {
      const response = await fetch(path, { method, ...(body && { body }) });
      if (!response.ok) throw new Error(`${path}: ${await response.text()}`);
      return response.json();
    },
    [method, path, body && JSON.stringify(body)] as [string, string, string | undefined],
  );
}

const width = (page: Page) => page.viewportSize()?.width ?? 0;
const isPhone = (page: Page) => width(page) < 640;
const isTouch = (page: Page) => width(page) < 1024;
const press = (page: Page, name: string) => {
  const button = page.getByRole('main').getByRole('button', { name, exact: true });
  return isTouch(page) ? button.tap() : button.click();
};
const panes = (page: Page) => page.getByRole('region', { name: /^Terminal/ });
const pane = (page: Page, name: string) =>
  page.getByRole('region', { name: `Terminal: ${name}`, exact: true });
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Terminal tabs' });

async function choose(page: Page, menu: string, item: string) {
  await press(page, menu);
  const choice = page.getByRole('menuitem', { name: item, exact: true });
  await (isTouch(page) ? choice.tap() : choice.click());
}
const more = (page: Page, item: string) => choose(page, 'More for terminals', item);
/** What has a button of its own where there is room, and is in a menu on phones. */
const control = (page: Page, name: string) => {
  if (!isPhone(page)) {
    return name === 'New space' ? more(page, name) : press(page, name);
  }
  return name.startsWith('Zoom') ? more(page, name) : choose(page, 'Open a shell', name);
};
const zoomOut = (page: Page) => control(page, isPhone(page) ? 'Zoom out' : 'Zoom');

async function showTerminal(page: Page) {
  if (isPhone(page)) await choose(page, 'More', 'Terminal');
  else await press(page, 'Terminal');
  await expect(page.locator('.xterm-rows').first()).toBeVisible();
}

/** Types a line in the terminal in front, as the device can. */
async function type(page: Page, line: string) {
  if (isTouch(page)) {
    await page.getByLabel('Type in the shell').fill(line);
    await press(page, 'Run');
  } else {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
}

/** Each tab with its terminals, as the session keeps them. */
const arranged =
  (
    runner: Fixtures['runner'],
    page: Page,
    { workspaceId, machineId, agentId }: Fixtures['agent'],
  ) =>
  async () => {
    const { spaces } = await call(
      page,
      'GET',
      `/api/w/${workspaceId}/machines/${machineId}/terminals`,
    );
    const kept = JSON.parse(
      String(await runner({ do: 'ask', workspaceId, args: ['ls', '--json'] })),
    ).terminals.length;
    const name = (id: string) => (id === agentId ? 'agent' : 'shell');
    return {
      running: kept,
      spaces: spaces.map((space: { tabs: { columns: string[][] }[] }) =>
        space.tabs.map(({ columns }) => columns.map((column) => column.map(name))),
      ),
    };
  };

test('terminals are split, zoomed, named, moved and closed, in the session itself', async ({
  app: { page },
  runner,
  agent,
}) => {
  test.slow();
  const now = arranged(runner, page, agent);
  await showTerminal(page);
  await expect(page.locator('.xterm-rows').first()).toContainText('Retry failed refunds');

  // A shell beside an agent opens in its folder.
  await control(page, 'Split right');
  await expect(panes(page)).toHaveCount(2);
  const shell = pane(page, 'storefront');
  await expect(shell).toHaveAttribute('data-active', 'true');
  await expect(shell.locator('.xterm-rows')).toContainText('$');
  await type(page, 'pwd');
  await expect(shell.locator('.xterm-rows')).toContainText(agent.folder);
  expect(await now()).toEqual({ running: 2, spaces: [[[['agent'], ['shell']]]] });
  await expectAccessible(page);

  // Zoom is kept where the terminals are, so a reload shows it too.
  await control(page, 'Zoom');
  await expect(panes(page)).toHaveCount(1);
  await page.reload();
  await showTerminal(page);
  await expect(panes(page)).toHaveCount(1);
  await zoomOut(page);
  await expect(panes(page)).toHaveCount(2);

  await control(page, 'Split below');
  await expect(panes(page)).toHaveCount(3);
  await control(page, 'New tab');
  await expect(panes(page)).toHaveCount(1);
  await more(page, 'Rename tab');
  await page.getByRole('textbox', { name: 'Name' }).fill('Server');
  await page.keyboard.press('Enter');
  if (isPhone(page)) {
    const chooser = page.getByRole('toolbar', { name: 'Terminals' }).getByText('Server');
    await expect(chooser).toBeVisible();
    await chooser.tap();
    const list = page.getByRole('dialog', { name: 'Terminals' });
    await expectAccessible(page);
    await list.getByRole('button').first().tap();
    await expect(panes(page)).toHaveCount(3);
    await page.getByRole('toolbar', { name: 'Terminals' }).getByText('of 2').tap();
    await list.getByRole('button', { name: 'Server' }).tap();
  } else {
    await expect(tabs(page).getByRole('button', { name: 'Server' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  }
  await expect(panes(page)).toHaveCount(1);

  // The tab to the front, and then to a space of its own that gets a name.
  await more(page, 'Move tab');
  const moving = page.getByRole('dialog', { name: 'Move this tab' });
  await moving.getByRole('button', { name: /^Before / }).click();
  await expect(moving).toBeHidden();
  await expect.poll(async () => (await now()).spaces[0][0]).toEqual([['shell']]);
  await more(page, 'Move tab');
  await moving.getByRole('button', { name: 'A new space' }).click();
  await expect.poll(async () => (await now()).spaces.length).toBe(2);
  await more(page, 'Rename space');
  await page.getByRole('textbox', { name: 'Name' }).fill('Servers');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();

  // The terminal goes beside the agent, and with it goes the space that only had that.
  await more(page, 'Move terminal');
  const movingOne = page.getByRole('dialog', { name: 'Move this terminal' });
  await expectAccessible(page);
  await movingOne.getByRole('button', { name: 'Below Retry failed refunds' }).click();
  await expect(panes(page)).toHaveCount(4);
  expect((await now()).spaces).toHaveLength(1);

  // What runs is named before it is closed.
  await type(page, 'sleep 300 & sleep 301');
  await expect(pane(page, 'sleep in storefront')).toBeVisible();
  await more(page, 'Close terminal');
  const closing = page.getByRole('dialog', { name: 'Close this terminal?' });
  await expect(closing).toContainText('sleep');
  await expectAccessible(page);
  await closing.getByRole('button', { name: 'Cancel' }).click();
  expect((await now()).running).toBe(4);
  await more(page, 'Close terminal');
  await closing.getByRole('button', { name: 'Close terminal' }).click();
  await expect(panes(page)).toHaveCount(3);
  expect((await now()).running).toBe(3);

  // A tab with an agent says so. The terminal of the agent itself is ended as an agent.
  await more(page, 'Close tab');
  await expect(page.getByRole('alert')).toContainText('Stop it or move it first');
  await press(page, 'Dismiss');
  await pane(page, 'Retry failed refunds').getByRole('button').first().click();
  await more(page, 'Close terminal');
  await expect(page.getByRole('dialog', { name: 'Stop this agent?' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop agent' }).click();
  await expect(page.getByText('It stopped')).toBeVisible();
  await expect.poll(now).toMatchObject({ running: 2 });

  // The shells that were beside it stay, and are reached from their machine.
  await page.goto(`/w/${agent.workspaceId}/machines/${agent.machineId}`);
  await page.getByRole('link', { name: 'Terminals' }).click();
  await expect(panes(page)).toHaveCount(2);
  await expectAccessible(page);
  await more(page, 'Close space');
  await expect(page.getByText('No terminals are open')).toBeVisible();
  await press(page, 'Open a shell');
  await expect(panes(page)).toHaveCount(1);
  expect(await now()).toEqual({ running: 1, spaces: [[[['shell']]]] });
});
