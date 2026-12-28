import { expect } from '@playwright/test';
import { test } from './hub';

test('shows the hub running, going away and coming back', async ({ page, hub }) => {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'The hub is running' })).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(0);
  expect(problems).toEqual([]);

  await hub.stop();
  await expect(page.getByRole('heading', { name: "Can't reach the hub" })).toBeVisible({
    timeout: 10_000,
  });

  await hub.restart();
  await page.getByRole('button', { name: 'Check now' }).click();
  await expect(page.getByRole('heading', { name: 'The hub is running' })).toBeVisible();
});

test('an address that does not exist leads back to the start page', async ({ page, hasTouch }) => {
  await page.goto('/no/such/page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  const link = page.getByRole('link', { name: 'Go to the start page' });
  if (hasTouch) expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await link.click();
  await expect(page.getByRole('heading', { name: 'The hub is running' })).toBeVisible();
});

test('a check that takes long shows that it is running, without moving anything', async ({
  page,
  hub,
  hasTouch,
}) => {
  await page.goto('/');
  await hub.stop();
  const check = page.getByRole('button', { name: 'Check now' });
  await expect(check).toBeVisible({ timeout: 10_000 });
  const before = await check.boundingBox();
  if (hasTouch) expect(before?.height).toBeGreaterThanOrEqual(44);

  // Hangs, as a hub that has stopped answering does.
  await page.route('**/api/health', () => {});
  await check.click();
  const checking = page.getByRole('button', { name: 'Check now working' });
  await expect(checking).toBeVisible();
  await expect(checking).toBeFocused();
  expect(await checking.boundingBox()).toEqual(before);

  await page.unroute('**/api/health');
  await expect(checking).toBeHidden({ timeout: 15_000 });
  await expect(check).toBeVisible();
});

test('no state is wider than the screen', async ({ page, hub }) => {
  await page.goto('/');
  await hub.stop();
  await expect(page.getByRole('button', { name: 'Check now' })).toBeVisible({ timeout: 10_000 });
  const tooWide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(tooWide).toBe(false);
});
