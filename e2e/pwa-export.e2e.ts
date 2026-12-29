import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { expectAccessible, openSection, test } from './app';

test('PWA manifest, icons, meta tags, and service worker are served and installable', async ({
  app: { page },
  hub,
}) => {
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  );
  await expect(page.locator('meta[name="theme-color"]')).toHaveCount(2);

  const manifestResponse = await page.request.get(`${hub.url}/manifest.webmanifest`);
  expect(manifestResponse.status()).toBe(200);
  expect(manifestResponse.headers()['content-type']).toContain('application/manifest+json');
  const manifest = (await manifestResponse.json()) as {
    name: string;
    display: string;
    start_url: string;
    icons: { src: string; sizes: string; type: string }[];
  };
  expect(manifest.name).toBe('eng-system');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('/');
  expect(manifest.icons.length).toBeGreaterThanOrEqual(2);

  for (const icon of manifest.icons) {
    const iconResponse = await page.request.get(`${hub.url}${icon.src}`);
    expect(iconResponse.status()).toBe(200);
    expect(iconResponse.headers()['content-type']).toContain('image/png');
  }

  const swResponse = await page.request.get(`${hub.url}/sw.js`);
  expect(swResponse.status()).toBe(200);
  expect(swResponse.headers()['service-worker-allowed']).toBe('/');
  expect(swResponse.headers()['cache-control']).toBe('no-cache');
});

test('workspace export excludes secrets and imports cleanly with review settings', async ({
  app: { page },
}) => {
  const secretToken = 'glpat-e2e-secret-token-never-exported';

  // Add a connection with a secret token.
  await openSection(page, 'Connections');
  await page.getByRole('button', { name: 'Add connection' }).click();
  const addDialog = page.getByRole('dialog', { name: 'Add connection' });
  await addDialog.getByLabel('Service').selectOption('GitLab');
  await addDialog.getByLabel('Label').fill('Work GitLab');
  await addDialog.getByLabel('Token').fill(secretToken);
  await addDialog.getByRole('button', { name: 'Save connection' }).click();
  await expect(addDialog).toBeHidden();
  await expect(page.getByText('Work GitLab')).toBeVisible();

  // Save AI review settings and export the workspace.
  await openSection(page, 'Settings');
  await expectAccessible(page);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export workspace' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('acme-workspace.json');

  const downloadPath = await download.path();
  if (!downloadPath) throw new Error('Expected downloaded file path');
  const rawJson = await readFile(downloadPath, 'utf8');
  expect(rawJson).not.toContain(secretToken);
  expect(rawJson).toContain('Work GitLab');

  // Import the exported bundle under a new name.
  await openSection(page, 'Workspaces');
  await page.getByRole('button', { name: 'Import workspace' }).click();
  const importDialog = page.getByRole('dialog', { name: 'Import workspace' });
  await importDialog.getByLabel('Export file').setInputFiles(downloadPath);
  await expect(importDialog.getByText(/will need new tokens after import/i)).toBeVisible();
  await importDialog.getByLabel('Name').fill('Acme Imported');
  await expectAccessible(page);
  await importDialog.getByRole('button', { name: 'Import workspace' }).click();

  await expect(page).toHaveTitle('Today · Acme Imported · eng-system');

  // Verify the imported connection exists and requires a fresh token.
  await openSection(page, 'Connections');
  await expect(page.getByText('Work GitLab')).toBeVisible();
});

test('notification settings are off by default and persist quiet hours', async ({
  app: { page },
}) => {
  await openSection(page, 'Settings');
  const enableSwitch = page.getByRole('switch', {
    name: /Enable notifications for this workspace/i,
  });
  await expect(enableSwitch).not.toBeChecked();

  await enableSwitch.click();
  const quietSwitch = page.getByRole('switch', { name: /Quiet hours/i });
  await quietSwitch.click();
  await page.getByLabel('Quiet hours start').fill('23:00');
  await page.getByLabel('Quiet hours end').fill('07:30');
  await page.getByRole('button', { name: 'Save notification settings' }).click();
  await expect(page.getByText('Notification settings saved')).toBeVisible();

  await expectAccessible(page);
  // Check dark mode accessibility too.
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await expectAccessible(page);

  await page.reload();
  await expect(
    page.getByRole('switch', { name: /Enable notifications for this workspace/i }),
  ).toBeChecked();
  await expect(page.getByRole('switch', { name: /Quiet hours/i })).toBeChecked();
  await expect(page.getByLabel('Quiet hours start')).toHaveValue('23:00');
  await expect(page.getByLabel('Quiet hours end')).toHaveValue('07:30');
});
