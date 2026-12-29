import { spawnSync } from 'node:child_process';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { createWorkspace, expectAccessible, openSection, test } from './app';

const colourOf = 'data-workspace-colour';

test('switching keeps the section and changes colour, title and address', async ({
  app: { page },
  hasTouch,
}) => {
  await openSection(page, 'Workspaces');
  await page.getByRole('button', { name: 'New workspace' }).click();
  await page.getByText('Magenta').click();
  await createWorkspace(page, 'Side projects');
  await expect(page.locator('html')).toHaveAttribute(colourOf, 'magenta');
  await openSection(page, 'Audit log');
  await expect(page).toHaveTitle('Audit log · Side projects · eng-system');
  const address = page.url();

  if (hasTouch) {
    await page.getByRole('button', { name: 'Workspace: Side projects' }).tap();
    await page.getByRole('menuitemradio', { name: 'Acme' }).tap();
  } else {
    await page.keyboard.press('Alt+Shift+Digit1');
  }
  await expect(page).toHaveTitle('Audit log · Acme · eng-system');
  await expect(page.locator('html')).toHaveAttribute(colourOf, 'cobalt');
  expect(page.url()).not.toBe(address);

  // A link opens its own workspace, whichever was open last.
  await page.goto(address);
  await expect(page).toHaveTitle('Audit log · Side projects · eng-system');
  await page.goto('/');
  // Nothing is connected here yet, so that comes first.
  await expect(page).toHaveTitle('Connections · Side projects · eng-system');
});

async function addWorkspace(page: Page, name: string) {
  await openSection(page, 'Workspaces');
  await page.getByRole('button', { name: 'New workspace' }).click();
  await createWorkspace(page, name);
}

test('switching on a page of one item opens the list of its kind', async ({ app: { page } }) => {
  const first = page.url().replace(/\/today$/, '');
  await openSection(page, 'Workspaces');
  await page.getByRole('button', { name: 'New workspace' }).click();
  await createWorkspace(page, 'Side projects');
  const second = page.url().replace(/\/today$/, '');
  for (const [from, to] of [
    ['reviews/abc', 'reviews'],
    ['reviews/abc/submit?list=mine', 'reviews'],
    ['tickets/WEB-1?site=abc', 'tickets'],
    ['agents/abc?show=changes', 'agents'],
    ['projects/abc', 'projects'],
    ['projects/abc/library/def', 'projects'],
    ['machines/abc', 'machines'],
    ['machines/abc/terminals', 'machines'],
    ['library/abc', 'library'],
    ['machines/add', 'machines/add'],
    ['settings/agents', 'settings/agents'],
    ['workspaces', 'workspaces'],
  ]) {
    await page.goto(`${second}/${from}`);
    await expect(page.getByRole('main')).toBeVisible();
    await page.keyboard.press('Alt+Shift+Digit1');
    await expect(page).toHaveURL(`${first}/${to}`);
  }
});

test('switching asks before it discards what was typed', async ({ app: { page } }) => {
  await addWorkspace(page, 'Side projects');
  await openSection(page, 'Settings');
  const switchToAcme = async () => {
    await page.getByRole('button', { name: 'Workspace: Side projects' }).click();
    await page.getByRole('menuitemradio', { name: 'Acme' }).click();
  };
  await page.getByLabel('Name').fill('Half typed');
  await switchToAcme();
  const dialog = page.getByRole('dialog', { name: 'Discard what you typed?' });
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Name')).toHaveValue('Half typed');
  await expect(page).toHaveTitle('Settings · Side projects · eng-system');

  await switchToAcme();
  await dialog.getByRole('button', { name: 'Discard and switch' }).click();
  await expect(page).toHaveTitle('Settings · Acme · eng-system');
  await expect(page.getByLabel('Name')).toHaveValue('Acme');

  // Saved text is not lost, so nothing is asked.
  await page.getByLabel('Name').fill('Acme Corporation');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved')).toBeVisible();
  await page.getByRole('button', { name: 'Workspace: Acme Corporation' }).click();
  await page.getByRole('menuitemradio', { name: 'Side projects' }).click();
  await expect(page).toHaveTitle('Settings · Side projects · eng-system');
});

test('a long name is readable and overlaps nothing', async ({ app: { page }, hasTouch }) => {
  const name = 'Northwind storefront platform team';
  await addWorkspace(page, name);
  const switcher = page.getByRole('button', { name: `Workspace: ${name}` });
  const isCut = await switcher
    .locator('span')
    .evaluate(
      (text) => text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight,
    );
  expect(isCut).toBe(false);
  if (!hasTouch) {
    await switcher.hover();
    await expect(page.getByRole('tooltip', { name })).toBeVisible();
  }

  await openSection(page, 'Workspaces');
  const row = page.getByRole('listitem').filter({ hasText: name });
  const title = await row.getByRole('link').boundingBox();
  const meta = await row.getByText('Open now').boundingBox();
  if (!title || !meta) throw new Error('The row is not on the screen');
  expect(title.x + title.width).toBeLessThanOrEqual(meta.x);
});

test('a workspace that lost its data says so, and the others work', async ({
  app: { page },
  hub,
}) => {
  const id = new URL(page.url()).pathname.split('/')[2] ?? '';
  await addWorkspace(page, 'Side projects');
  await hub.stop();
  await rm(join(hub.environment.HUB_DATA_DIR ?? '', 'workspaces', id), { recursive: true });
  await hub.restart();

  await page.goto(`/w/${id}/settings`);
  await expect(page.getByRole('heading', { name: 'Workspace damaged' })).toBeVisible();
  await expect(page.getByText(`workspaces/${id}`)).toBeVisible();
  await expectAccessible(page);
  await openSection(page, 'Workspaces');
  await expect(page.getByRole('listitem').filter({ hasText: 'Acme' })).toContainText('Damaged');
  await page.getByRole('link', { name: 'Side projects' }).click();
  await expect(page.getByText('You are clear')).toBeVisible();
});

test('a backup that is without a workspace says so, until it is whole again', async ({
  app: { page },
  hub,
}) => {
  const id = new URL(page.url()).pathname.split('/')[2] ?? '';
  const file = join(hub.environment.HUB_DATA_DIR ?? '', 'workspaces', id, 'workspace.sqlite');
  const notice = page.getByRole('status').filter({ hasText: 'The last backup is without “Acme”' });
  const backUp = () =>
    spawnSync('bun', [fileURLToPath(new URL('../apps/hub/src/backup.ts', import.meta.url))], {
      env: { ...process.env, ...hub.environment },
    }).status;
  await addWorkspace(page, 'Side projects');
  const other = page.url();
  await hub.stop();
  await rename(file, `${file}.kept`);
  await writeFile(file, 'not a database');
  expect(backUp()).toBe(1);
  await hub.restart();
  await page.goto(other);
  await expect(notice).toContainText('Earlier backups of it are kept');
  await expectAccessible(page);
  await openSection(page, 'Workspaces');
  await expect(notice).toBeVisible();

  await rename(`${file}.kept`, file);
  expect(backUp()).toBe(0);
  await page.goto(other);
  await expect(page.getByText('You are clear')).toBeVisible();
  await expect(notice).toBeHidden();
});

test('a workspace is renamed, archived after asking, and restored', async ({ app: { page } }) => {
  await openSection(page, 'Settings');
  await page.getByLabel('Name').fill('');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Enter a name.')).toBeVisible();
  await page.getByLabel('Name').fill('Acme Corporation');
  await page.getByText('Plum').click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('button', { name: 'Workspace: Acme Corporation' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute(colourOf, 'plum');

  const address = page.url();
  await page.getByRole('button', { name: 'Archive workspace' }).click();
  const dialog = page.getByRole('dialog', { name: 'Archive Acme Corporation?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Archive workspace' }).click();
  await dialog.getByRole('button', { name: 'Archive workspace' }).click();

  await expect(page.getByRole('heading', { name: 'Create a workspace' })).toBeVisible();
  await page.goto(address);
  await expect(page.getByText('This workspace is archived')).toBeVisible();
  await expect(page.getByLabel('Name')).toBeHidden();
  await openSection(page, 'Connections');
  await expect(page.getByRole('button', { name: 'Add connection' })).toBeHidden();
  await page.getByRole('button', { name: 'Restore workspace' }).click();
  await expect(page.getByText('This workspace is archived')).toBeHidden();

  await openSection(page, 'Audit log');
  await expect(page.getByRole('list', { name: 'Audit log' })).toContainText(
    'Acme to Acme Corporation',
  );
});

test('a connection is added, replaced and removed, and never shows its token', async ({
  app: { page },
}) => {
  await openSection(page, 'Connections');
  await page.getByRole('button', { name: 'Add connection' }).click();
  const add = page.getByRole('dialog', { name: 'Add connection' });
  await add.getByLabel('Service').selectOption('GitLab');
  await add.getByLabel('Label').fill('Work account');
  await add.getByRole('button', { name: 'Save connection' }).click();
  await expect(add.getByText('Paste the token.')).toBeVisible();
  await add.getByLabel('Token').fill('glpat-secret');
  await add.getByRole('button', { name: 'Save connection' }).click();
  const list = page.getByRole('list', { name: 'Connections' });
  await expect(list).toContainText('Not checked yet');

  await page.getByRole('button', { name: 'Replace token of Work account' }).click();
  const replace = page.getByRole('dialog');
  await expect(replace.getByLabel('Token')).toHaveValue('');
  await replace.getByLabel('Token').fill('glpat-other');
  await replace.getByRole('button', { name: 'Replace token' }).click();
  await expect(replace).toBeHidden();
  expect(await page.content()).not.toContain('glpat-');

  await page.getByRole('button', { name: 'Remove Work account' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove connection' }).click();
  await expect(page.getByText('Nothing is connected yet')).toBeVisible();

  await openSection(page, 'Audit log');
  const log = page.getByRole('list', { name: 'Audit log' });
  for (const entry of ['Added a connection', 'Replaced a token', 'Removed a connection']) {
    await expect(log).toContainText(entry);
  }
});

test('a guide leads to the page where each token is made', async ({ app: { page } }) => {
  await openSection(page, 'Connections');
  await page.getByRole('button', { name: 'Add connection' }).click();
  const add = page.getByRole('dialog', { name: 'Add connection' });
  const create = add.getByRole('link', { name: 'Create a token on' });
  await expect(create).toBeHidden();
  await add.getByText('How to get a GitHub token').focus();
  await page.keyboard.press('Enter');
  await expect(create).toHaveAttribute('href', /^https:\/\/github\.com\/.+pull_requests=write/);
  await expect(create).toHaveAttribute('target', '_blank');
  await expectAccessible(page);

  await add.getByLabel('Service').selectOption('GitLab');
  await add.getByText('How to get a GitLab token').click();
  await expect(create).toHaveAttribute('href', /^https:\/\/gitlab\.com\/.+scopes=api/);
  await add.getByLabel('Address').fill('git.example');
  await expect(create).toBeHidden();
  await add.getByLabel('Address').fill('https://git.example.com');
  await expect(create).toHaveAttribute('href', /^https:\/\/git\.example\.com\/.+scopes=api/);
  await expectAccessible(page);
  await add.getByLabel('Label').fill('Own GitLab');
  await add.getByLabel('Token').fill('glpat-secret');
  await add.getByRole('button', { name: 'Save connection' }).click();

  await page.getByRole('button', { name: 'Replace token of Own GitLab' }).click();
  const replace = page.getByRole('dialog', { name: 'Replace the token of Own GitLab' });
  await replace.getByText('How to get a GitLab token').click();
  await expect(replace.getByRole('link', { name: 'Create a token on' })).toHaveAttribute(
    'href',
    /^https:\/\/git\.example\.com\//,
  );
});

test('losing the hub keeps what was typed, and it recovers by itself', async ({
  app: { page },
  hub,
}) => {
  await openSection(page, 'Settings');
  await page.getByLabel('Name').fill('Half typed');
  await hub.stop();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText("The hub didn't answer.")).toBeVisible();
  await expect(page.getByText("Can't reach the hub")).toBeVisible();
  await expect(page.getByLabel('Name')).toHaveValue('Half typed');

  await hub.restart();
  await expect(page.getByText("Can't reach the hub")).toBeHidden({ timeout: 10_000 });
  await expect(page.getByLabel('Name')).toHaveValue('Half typed');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('button', { name: 'Workspace: Half typed' })).toBeVisible();
});

test('opening the app without the hub waits for it', async ({ app: { page } }) => {
  // The page itself comes from the hub, so only its answers are cut off here.
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByText("Can't reach the hub")).toBeVisible();
  await page.unroute('**/api/**');
  await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible({
    timeout: 10_000,
  });
});

test('opening the app leads to Today once something is connected', async ({ app: { page } }) => {
  await openSection(page, 'Connections');
  await page.getByRole('button', { name: 'Add connection' }).click();
  const add = page.getByRole('dialog', { name: 'Add connection' });
  await add.getByLabel('Label').fill('Work account');
  await add.getByLabel('Token').fill('test-token');
  await add.getByRole('button', { name: 'Save connection' }).click();
  await expect(page.getByRole('list', { name: 'Connections' })).toContainText('Work account');
  await page.goto('/');
  await expect(page).toHaveTitle('Today · Acme · eng-system');
});

test('unknown addresses lead back', async ({ app: { page } }) => {
  await page.goto('/w/nope/audit');
  await expect(page.getByRole('heading', { name: 'Workspace not found' })).toBeVisible();
  await page.goto('/no/such/page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to the start page' }).click();
  await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every page is accessible and fits in ${colorScheme}`, async ({ app: { page } }) => {
    test.setTimeout(60_000);
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.reload();
    await expectAccessible(page);
    await openSection(page, 'Connections');
    await page.getByRole('button', { name: 'Add connection' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    for (const section of ['Audit log', 'Settings', 'Workspaces', 'Sign-in']) {
      await openSection(page, section);
      await expect(page.getByRole('status')).toHaveCount(0);
      await expectAccessible(page);
    }
  });
}

test('the page that is open answers the pointer in the navigation, and still stands out', async ({
  app: { page },
}) => {
  if ((page.viewportSize()?.width ?? 0) < 1024) {
    await openSection(page, 'Connections');
    await page.getByRole('button', { name: 'More', exact: true }).click();
    const current = page.getByRole('menuitem', { name: 'Connections' });
    await page.getByRole('menuitem', { name: 'Projects' }).hover();
    const fill = () => current.evaluate((item) => getComputedStyle(item).backgroundColor);
    const atRest = await fill();
    await current.hover();
    expect(await fill()).not.toBe(atRest);
    return;
  }
  const settings = page.getByRole('link', { name: 'Settings', exact: true });
  await settings.click();
  const pages = page.getByRole('group', { name: 'Settings pages' });
  await expect(pages.getByRole('link', { name: 'General' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  const open = pages.getByRole('link', { name: 'Agent defaults' });
  const other = pages.getByRole('link', { name: 'AI reviews' });
  await open.click();
  await expect(open).toHaveAttribute('aria-current', 'page');
  await page.mouse.move(800, 600);
  await expect(open).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.36)');
  await open.hover();
  await expect(open).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.24)');
  await other.hover();
  await expect(other).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.12)');
  await settings.hover();
  await expect(settings).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.12)');
  await settings.click();
  await expect(pages).toBeHidden();
  await expect(page.getByRole('heading', { level: 1, name: 'Agent settings' })).toBeVisible();
});
