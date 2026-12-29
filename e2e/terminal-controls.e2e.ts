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

/** Until a press counts for the terminal that is in front now. */
const settle = (page: Page) => page.waitForTimeout(700);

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

  // What runs is named before it is closed. What was moved has the focus.
  if (!isTouch(page)) await expect(panes(page).locator('textarea:focus')).toHaveCount(1);
  await type(page, 'sleep 300 & sleep 301');
  await expect(pane(page, 'sleep in storefront')).toBeVisible();
  await more(page, 'Close terminal');
  const closing = page.getByRole('dialog', { name: 'Close this terminal?' });
  await expect(closing).toContainText('sleep');
  await expectAccessible(page);
  await closing.getByRole('button', { name: 'Cancel' }).click();
  expect((await now()).running).toBe(4);
  await more(page, 'Close terminal');
  await expect(closing).toBeVisible();
  await settle(page);
  await closing.getByRole('button', { name: 'Close terminal' }).click();
  await expect(panes(page)).toHaveCount(3);
  expect((await now()).running).toBe(3);

  // A tab with an agent says so. The terminal of the agent itself is ended as an agent.
  await settle(page);
  await more(page, 'Close tab');
  await expect(page.getByRole('alert')).toContainText('Stop it or move it first');
  await press(page, 'Dismiss');
  await pane(page, 'Retry failed refunds').getByRole('button').first().click();
  await settle(page);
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
  await settle(page);
  await more(page, 'Close space');
  await expect(page.getByText('No terminals are open')).toBeVisible();
  await press(page, 'Open a shell');
  await expect(panes(page)).toHaveCount(1);
  expect(await now()).toEqual({ running: 1, spaces: [[[['shell']]]] });
});

test('a terminal is searched and copied, also over plain HTTP', async ({
  app: { page },
  agent,
}) => {
  // What browsers do on an address without a certificate.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined }),
  );
  await page.goto(`/w/${agent.workspaceId}/machines/${agent.machineId}/terminals`);
  await expect(panes(page)).toHaveCount(1);
  await control(page, 'New space');
  const rows = page.locator('.xterm-rows');
  await expect(rows).toContainText('$');
  await type(page, 'seq -f "row %g of many" 1 300');
  await expect(rows).toContainText('row 300 of many');

  await press(page, 'Search');
  const box = page.getByRole('textbox', { name: 'Search the terminal' });
  await box.fill('ROW 12');
  await expect(page.getByRole('search').getByRole('status')).toHaveText('11 of 11');
  await expect(rows).toContainText('row 129 of many');
  await press(page, 'Older');
  await expect(page.getByRole('search').getByRole('status')).toHaveText('10 of 11');
  await expectAccessible(page);
  await box.fill('not there');
  await expect(page.getByRole('search').getByRole('status')).toHaveText('Nothing');
  await box.fill('row 77 of');
  await press(page, 'Close search');

  // What the search marked is what is copied.
  await press(page, 'Copy');
  await expect(page.getByRole('main').getByRole('button', { name: 'Copied' })).toBeVisible();
  await press(page, 'Search');
  await box.fill('nothing like it');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(box).toHaveValue('row 77 of');
  await box.fill('nothing like it');
  await press(page, 'Close search');

  // With nothing marked, all of it can be taken.
  await press(page, 'Copy');
  const all = page.getByRole('dialog', { name: 'Copy from the terminal' });
  await expect(all).toContainText('row 1 of many');
  await expectAccessible(page);
  const copyAll = all.getByRole('button', { name: /^Copy/ });
  await copyAll.click();
  await expect(copyAll).toHaveText('Copied');
});

test('every control has a key where there is a keyboard, once the terminal is left', async ({
  app: { page },
  runner,
  agent,
}) => {
  // Tablets and phones can have one too, but a new terminal does not take the focus there.
  const now = arranged(runner, page, agent);
  await page.goto(`/w/${agent.workspaceId}/machines/${agent.machineId}/terminals`);
  await expect(panes(page)).toHaveCount(1);
  const keys = async (...pressed: string[]) => {
    for (const key of pressed) {
      await expect(page.getByRole('toolbar', { name: 'Terminals' })).toHaveAttribute(
        'aria-busy',
        'false',
      );
      await page.keyboard.press(key);
    }
  };
  const dialog = page.getByRole('dialog');
  // A new terminal has the focus, so it is left each time.
  const opens = async (key: string, count: number) => {
    await keys(key);
    await expect(panes(page)).toHaveCount(count);
    if (isTouch(page)) return;
    await expect(panes(page).locator('textarea:focus')).toHaveCount(1);
    await keys('F6');
  };
  await opens('r', 2);
  await opens('b', 3);
  expect((await now()).spaces).toEqual([[[['agent'], ['shell', 'shell']]]]);
  await keys('z');
  await expect(panes(page)).toHaveCount(1);
  await keys('z');
  await expect(panes(page)).toHaveCount(3);
  await keys('n');
  await expect(pane(page, 'Retry failed refunds')).toHaveAttribute('data-active', 'true');
  await keys('p');
  await expect(pane(page, 'Retry failed refunds')).not.toHaveAttribute('data-active', 'true');
  await opens('t', 1);
  await keys('[');
  await expect(panes(page)).toHaveCount(3);
  await keys(']');
  await expect(panes(page)).toHaveCount(1);
  await opens('s', 1);
  expect((await now()).spaces).toHaveLength(2);
  await keys('{');
  await expect(panes(page)).toHaveCount(3);
  await keys('}');
  await expect(panes(page)).toHaveCount(1);
  for (const [key, name] of [
    ['m', 'Move this terminal'],
    ['M', 'Move this tab'],
    ['e', 'Rename this tab'],
    ['E', 'Rename this space'],
    ['y', 'Copy from the terminal'],
    ['?', 'Keyboard shortcuts'],
  ] as const) {
    await keys(key);
    await expect(dialog).toHaveAccessibleName(name);
    if (key === '?') await expectAccessible(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
  await keys('/');
  await expect(page.getByRole('textbox', { name: 'Search the terminal' })).toBeFocused();
  await page.keyboard.press('Escape');
  await keys('F6');
  await settle(page);
  await keys('x');
  await expect.poll(async () => (await now()).spaces.length).toBe(1);
  // What is typed in a terminal is for that alone.
  if (!isTouch(page)) {
    await keys('i');
    await page.keyboard.type('Qx');
    await page.keyboard.press('F6');
  }
  expect((await now()).running).toBe(4);
  await keys(']');
  await expect(panes(page)).toHaveCount(1);
  await settle(page);
  await keys('X');
  await expect.poll(now).toEqual({ running: 3, spaces: [[[['agent'], ['shell', 'shell']]]] });
});

test('a press meant for one terminal closes no other one', async ({
  app: { page },
  runner,
  agent,
}) => {
  const now = arranged(runner, page, agent);
  const { machineId, workspaceId } = agent;
  const terminals = `/api/w/${workspaceId}/machines/${machineId}/terminals`;
  await page.goto(`/w/${workspaceId}/machines/${machineId}/terminals`);
  await expect(panes(page)).toHaveCount(1);

  // One that is asked for several times at once is one.
  const open = (id: string, from: string, place: string) =>
    call(page, 'POST', terminals, { do: 'open', id, from, place });
  const first = crypto.randomUUID();
  await Promise.all([1, 2, 3].map(() => open(first, agent.agentId, 'space')));
  expect(await now()).toEqual({ running: 2, spaces: [[[['agent']]], [[['shell']]]] });
  for (const _ of [1, 2, 3]) await open(crypto.randomUUID(), first, 'right');
  await page.reload();
  await expect(panes(page)).toHaveCount(1);
  await page.keyboard.press('}');
  await expect(panes(page)).toHaveCount(4);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await panes(page).last().getByRole('button').first().click();
  if (!isTouch(page)) await page.keyboard.press('F6');
  const bar = page.getByRole('toolbar', { name: 'Terminals' });
  await bar.getByRole('button', { name: 'Search' }).focus();
  await settle(page);

  // Held down, and then pressed again as soon as the next one is in front.
  for (const _ of [1, 2, 3, 4]) {
    await page.keyboard.down('x');
    await page.waitForTimeout(250);
  }
  await page.keyboard.up('x');
  await expect(panes(page)).toHaveCount(3);
  await settle(page);
  await page.keyboard.press('x');
  await expect(panes(page)).toHaveCount(2);
  await expect(bar).toHaveAttribute('aria-busy', 'false');
  await page.keyboard.press('x');
  await page.keyboard.press('X');
  await page.keyboard.press('Q');
  await page.waitForTimeout(1_000);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect((await now()).running).toBe(3);

  // The dialog changes under the pointer, so the second press confirms nothing.
  await control(page, 'New tab');
  await expect(panes(page)).toHaveCount(1);
  await expect(page.locator('.xterm-rows')).toContainText('$');
  await type(page, 'sleep 300 & (sleep 5; tail -f /dev/null) &');
  await settle(page);
  await more(page, 'Close terminal');
  const closing = page.getByRole('dialog', { name: 'Close this terminal?' });
  await expect(closing).toContainText('sleep');
  await expect(closing).not.toContainText('tail');
  await page.waitForTimeout(6_000);
  const confirm = closing.getByRole('button', { name: 'Close terminal' });
  await confirm.click();
  await expect(closing).toContainText('Something else runs there by now');
  await confirm.click();
  await page.waitForTimeout(400);
  await expect(closing).toContainText('tail');
  expect((await now()).running).toBe(4);
  await settle(page);
  await confirm.click();
  await expect(closing).toBeHidden();
  expect((await now()).running).toBe(3);
});

test('many tabs show the current one, and rows with one name are told apart', async ({
  app: { page },
  agent,
}) => {
  const { machineId, workspaceId } = agent;
  const terminals = `/api/w/${workspaceId}/machines/${machineId}/terminals`;
  await page.goto(`/w/${workspaceId}/machines/${machineId}/terminals`);
  await expect(panes(page)).toHaveCount(1);
  for (const _ of Array(12)) {
    const id = crypto.randomUUID();
    await call(page, 'POST', terminals, { do: 'open', id, from: agent.agentId, place: 'tab' });
  }
  await page.reload();
  await expect(panes(page)).toHaveCount(1);
  if (!isPhone(page)) {
    await page.getByRole('toolbar').getByRole('button', { name: 'Search' }).focus();
    await page.keyboard.press('[');
    const current = tabs(page).locator('[aria-current]');
    await expect(current).toHaveText('storefront');
    await expect(current).toBeInViewport({ ratio: 0.95 });
  }
  await more(page, 'Move terminal');
  const moving = page.getByRole('dialog', { name: 'Move this terminal' });
  const rows = moving.getByRole('list', { name: 'Beside another one' }).getByRole('listitem');
  const texts = await rows.allTextContents();
  expect(texts).toHaveLength(12);
  expect(new Set(texts).size).toBe(12);
  await expect(moving.getByRole('button', { name: 'Below storefront, Tab 5' })).toBeVisible();
  await expectAccessible(page);
  await page.screenshot({ path: test.info().outputPath('move.png') });
});

test('what was started elsewhere is looked at, and stays as it was', async ({
  app: { page },
  runner,
  agent,
}) => {
  const usual = async (...args: string[]) => String(await runner({ do: 'ask', args }));
  const start = [
    'run',
    '--bg',
    '--no-parent',
    '--cwd',
    agent.folder,
    '--',
    'claude',
    'My own work',
  ];
  await usual(...start);
  const look = async () => {
    const { terminals } = JSON.parse(await usual('ls', '--json'));
    const each = terminals.map(async ({ address }: { address: string }) => {
      const { cols, rows, labels, name, pid } = JSON.parse(await usual('get', address, '--json'));
      return { address, cols, rows, labels, name, pid };
    });
    return Promise.all(each);
  };
  const before = await look();
  expect(before).toHaveLength(1);

  await page.goto(`/w/${agent.workspaceId}/agents`);
  await expect(page.getByText('Started elsewhere')).toBeVisible();
  await page.getByRole('link', { name: 'Stand-in task' }).click();
  await showTerminal(page);
  await expect(page.locator('.xterm-rows')).toContainText('manual mode on');
  const main = page.getByRole('main');
  for (const name of ['Split right', 'Zoom', 'New tab', 'Open a shell', 'More for terminals']) {
    await expect(main.getByRole('button', { name })).toHaveCount(0);
  }
  await expect(main.getByRole('button', { name: 'Search' })).toBeVisible();
  await expectAccessible(page);
  await main.getByRole('button', { name: 'Search' }).focus();
  for (const key of ['r', 't', 'z', 'x', 'X', 'Q', 'm', 'e']) await page.keyboard.press(key);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  await page.setViewportSize({ width: width - 40, height: height - 200 });
  await page.waitForTimeout(800);
  expect(await look()).toEqual(before);
});
