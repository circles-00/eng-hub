import { expect } from '@playwright/test';
import { expectAccessible, openSection, test } from './app';

test('a terminal is connected with a token that is shown once, and can be revoked', async ({
  app: { page },
  hub,
}) => {
  await openSection(page, 'Settings');
  await expect(page.getByText('No terminal is connected')).toBeVisible();
  await page.getByRole('button', { name: 'Connect a terminal' }).click();
  await page.getByRole('button', { name: 'Make a token' }).click();
  await expect(page.getByText('Enter a name.')).toBeVisible();
  const name = `Laptop ${'with a very long name '.repeat(2)}`.trim();
  await page.getByRole('dialog').getByLabel('Name').fill(name);
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: `Connect ${name}` });
  const command = await dialog.getByLabel('command for Claude Code', { exact: true }).textContent();
  expect(command).toContain(`claude mcp add --scope user --transport http eng-acme-`);
  expect(command).toContain(` ${hub.url}/mcp --header "Authorization: Bearer eng_`);
  const token = /Bearer ([\w-]+)"/.exec(command ?? '')?.[1] ?? '';
  await expectAccessible(page);
  await dialog.getByRole('tab', { name: 'Codex' }).click();
  await expect(dialog.getByLabel('command for Codex', { exact: true })).toContainText(
    new RegExp(`export ENG_ACME_\\w{4}_TOKEN=${token}`),
  );
  await dialog.getByRole('tab', { name: 'Antigravity' }).click();
  await expect(dialog.getByLabel('command for Antigravity', { exact: true })).toContainText(
    'agy mcp add --header',
  );
  await page.keyboard.press('Escape');
  const leaving = page.getByRole('dialog', { name: 'Close without the token?' });
  await expect(leaving.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(leaving).toBeHidden();
  await expect(dialog.getByLabel('command for Antigravity', { exact: true })).toContainText(token);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Never used')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(token);

  const listTools = () =>
    page.request.post(`${hub.url}/mcp`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json, text/event-stream',
      },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
  expect((await listTools()).status()).toBe(200);
  await page.reload();
  await expect(page.getByText('Used just now')).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('button', { name: `Revoke ${name}` }).click();
  const confirm = page.getByRole('dialog', { name: `Revoke ${name}?` });
  await hub.stop();
  await confirm.getByRole('button', { name: 'Revoke terminal' }).click();
  await expect(confirm.getByRole('alert')).toBeVisible();
  await hub.restart();
  await confirm.getByRole('button', { name: 'Revoke terminal' }).click();
  await expect(page.getByText('No terminal is connected')).toBeVisible();
  expect((await listTools()).status()).toBe(401);

  await openSection(page, 'Audit log');
  await expect(page.getByText('Revoked a terminal')).toBeVisible();
});

test('a terminal of an archived workspace can still be revoked, and none can be added', async ({
  app: { page },
}) => {
  await openSection(page, 'Settings');
  await expect(page.getByText('Agents that the hub starts with Antigravity')).toBeVisible();
  const address = page.url();
  await page.getByRole('button', { name: 'Connect a terminal' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Laptop');
  await page.getByRole('button', { name: 'Make a token' }).click();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Close without it' }).click();
  await page.getByRole('button', { name: 'Archive workspace' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Create a workspace' })).toBeVisible();

  await page.goto(address);
  await expect(page.getByRole('button', { name: 'Connect a terminal' })).toBeHidden();
  await page.getByRole('button', { name: 'Revoke Laptop' }).click();
  await page.getByRole('button', { name: 'Revoke terminal' }).click();
  await expect(page.getByText('No terminal is connected')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect a terminal' })).toBeHidden();
});
