import { expect, type Page } from '@playwright/test';
import type { ConflictedFiles } from '../packages/core/src/index';
import { expectAccessible } from './app';
import { daysAgo, openReviews, setupProjectAndMachine, test } from './forges';

const branch = 'feature/retry-refunds';
const viewport = (page: Page) => page.viewportSize()?.width ?? 0;
const list = (page: Page) => page.getByRole('region', { name: 'Changes of the agent' });
const file = (page: Page, name: string) => list(page).locator('header').filter({ hasText: name });
const cleanGroup = (page: Page) =>
  list(page).getByRole('button', { name: 'Merged without conflicts' });

const edit = (path: string, before: string, after: string) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,3 +1,3 @@\n export async function refund(id: string) {\n-  ${before}\n+  ${after}\n }\n`;

const merged = Array.from(
  { length: 214 },
  (_, at) => `packages/catalogue/src/components/prices/price-list-${at}.ts`,
);
const diff = [
  ...merged.map((path) => edit(path, 'return 1;', 'return 2;')),
  edit('bun.lock', '"left": "1.0.0",', '"left": "1.1.0",'),
  edit('src/currency.ts', 'round(id);', 'roundHalfEven(id);'),
  edit('src/refunds/retry-refunds-that-time-out.ts', 'retry(id);', 'retry(id, { max: 5 });'),
].join('');

const found = (left: boolean): ConflictedFiles => ({
  ok: true,
  conflicts: [
    { path: 'assets/logo.png', left },
    { path: 'bun.lock', left: false },
    { path: 'src/refunds/retry-refunds-that-time-out.ts', left },
  ],
  changed: ['src/currency.ts'],
  missing: [],
});

test('files with conflicts come first, and the rest of a large merge is folded away', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  const title = 'Retry failed refunds instead of dropping them';
  await github({
    do: 'add',
    change: {
      ...{ repository: 'northwind/storefront', number: 1284, title },
      ...{ sourceBranch: branch, conflicts: true },
    },
    request: { at: daysAgo(1) },
  });
  await setupProjectAndMachine({ github, call, connected });
  await openReviews(page);
  await page.getByRole('button', { name: `Fix conflicts: ${title}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Fix conflicts with an agent' });
  await dialog.getByRole('button', { name: 'Start agent' }).click();
  await expect(page).toHaveURL(/\/agents\/[^/?]+(\?from=.+)?$/);
  const address = new URL(page.url()).pathname;
  const { folder } = await call('GET', `/api${address}`);
  await github({ do: 'agent_files', folder, work: { diff, uncommitted: ['src/currency.ts'] } });
  await github({ do: 'branch', name: branch, conflicts: found(true) });
  await page.goto(`${address}?show=changes`);

  // While conflicts are left. Those files are open, also a lock file, which is folded elsewhere.
  await expect(list(page)).toContainText('3 files, 2 with conflicts left');
  await expect(file(page, 'logo.png')).toContainText('Conflicts left');
  await expect(list(page)).toContainText('nothing of the merge is in it');
  await expect(file(page, 'bun.lock')).toContainText('Solved');
  await expect(list(page)).toContainText('"left": "1.1.0"');
  await expect(list(page)).toContainText('retry(id, { max: 5 });');
  await expect(list(page)).toContainText('Changed beyond the merge');
  await expect(cleanGroup(page)).toContainText('214 files');
  await expect(cleanGroup(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(file(page, 'price-list')).toHaveCount(0);
  await expectAccessible(page);

  // After the merge commit and a reload.
  await github({ do: 'branch', name: branch, conflicts: found(false) });
  await page.reload();
  await expect(list(page)).toContainText('3 files, all solved');
  await expect(list(page).getByText('Conflicts left')).toHaveCount(0);

  // One of the others can be opened and commented on, and the comment is in sight afterwards.
  await cleanGroup(page).click();
  const first = file(page, 'price-list-0.ts');
  await expect(first).toBeAttached();
  await expect(list(page)).not.toContainText('return 2;');
  await first.getByRole('button', { name: 'Show the lines' }).click();
  await expect(list(page)).toContainText('return 2;');
  await first.getByRole('button', { name: 'Comment on the file' }).click();
  const comment = page.getByLabel('Comment on whole file');
  await comment.fill('Why 2?');
  await expectAccessible(page);
  await page.reload();
  await expect(cleanGroup(page)).toHaveAttribute('aria-expanded', 'true');
  await list(page).evaluate((region) => region.scrollBy(0, 500));
  await expect(comment).toHaveValue('Why 2?');
  await comment
    .locator('xpath=../..')
    .getByRole('button', { name: 'Discard this comment' })
    .click();

  if (viewport(page) >= 1024) {
    await page.getByRole('button', { name: /full screen/i }).click();
    await expect(list(page)).toContainText('3 files, all solved');
  }

  // When Git can't tell, there is one list, with the reason.
  await github({ do: 'branch', name: branch, conflicts: { ok: false, reason: 'rewritten' } });
  await page.reload();
  await expect(page.getByText('All files are in one list.')).toBeVisible();
  await expect(cleanGroup(page)).toHaveCount(0);
  await expect(file(page, 'price-list-0.ts')).toBeVisible();
  await expectAccessible(page);
});
