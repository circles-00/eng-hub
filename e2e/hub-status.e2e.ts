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

test('an address that does not exist leads back to the start page', async ({ page }) => {
  await page.goto('/no/such/page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to the start page' }).click();
  await expect(page.getByRole('heading', { name: 'The hub is running' })).toBeVisible();
});

test('no state is wider than the screen', async ({ page, hub }) => {
  await page.goto('/');
  await hub.stop();
  await expect(page.getByRole('button', { name: 'Check now' })).toBeVisible({ timeout: 10_000 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
