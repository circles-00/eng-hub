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
  expect(command).toContain(
    `claude mcp add --scope user --transport http eng-acme ${hub.url}/mcp --header "Authorization: Bearer eng_`,
  );
  const token = /Bearer ([\w-]+)"/.exec(command ?? '')?.[1] ?? '';
  await expectAccessible(page);
  await dialog.getByRole('tab', { name: 'Codex' }).click();
  await expect(dialog.getByLabel('command for Codex', { exact: true })).toContainText(
    `export ENG_ACME_TOKEN=${token}`,
  );
  await dialog.getByRole('tab', { name: 'Antigravity' }).click();
  await expect(dialog.getByLabel('command for Antigravity', { exact: true })).toContainText(
    'agy mcp add --header',
  );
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
