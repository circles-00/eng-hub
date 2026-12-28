import { expect } from '@playwright/test';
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
  await expect(page).toHaveTitle('Connections · Side projects · eng-system');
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
  await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible({ timeout: 10_000 });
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
