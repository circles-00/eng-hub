import { expect, type Page } from '@playwright/test';
import { expectAccessible } from './app';
import { daysAgo, openReviews, test } from './forges';

const approve = (author: string) => ({ author, verdict: 'approve' as const, commit: 'abc' });
const row = (page: Page, title: string) =>
  page.getByRole('listitem').filter({ hasText: title }).last();

test('approved changes stand out on every tab, and the change says who approved', async ({
  app: { page },
  github,
  gitlab,
  connected,
}) => {
  expect(connected.github).not.toBe('');
  const mine = { repository: 'northwind/storefront', author: 'sam', createdAt: daysAgo(2) };
  const both = [approve('ana'), { ...approve('marta'), verdict: 'request_changes' as const }];
  await github({
    do: 'add',
    change: { ...mine, number: 1, title: 'Cache prices', reviews: [approve('ana')] },
  });
  await github({
    do: 'add',
    change: { ...mine, number: 2, title: 'Retry refunds', reviews: both },
  });
  await github({ do: 'add', change: { ...mine, number: 3, title: 'Tidy the footer' } });
  const mobile = { repository: 'company/mobile', author: 'sam', createdAt: daysAgo(3) };
  const reviews = [approve('konstantin-papadopoulos')];
  await gitlab({
    do: 'add',
    change: { ...mobile, number: 7, title: 'Show the total', reviews, approvalsNeeded: 2 },
  });
  await github({
    do: 'add',
    change: { ...mine, author: 'ben', number: 4, title: 'Sort by date', reviews },
    request: { at: daysAgo(1) },
  });
  await openReviews(page);
  await expect(row(page, 'Sort by date').getByText('Approved', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Mine' }).click();
  await expect(row(page, 'Cache prices').getByText('Approved', { exact: true })).toBeVisible();
  await expect(row(page, 'Tidy the footer')).not.toContainText(/approved/i);
  await expect(row(page, 'Show the total')).toContainText('Partly approved');
  // The request leads, as it still stands.
  await expect(row(page, 'Retry refunds')).toContainText(/Changes requested.*Approved/);
  await expectAccessible(page);

  await page.getByRole('link', { name: 'Cache prices' }).click();
  await expect(page.getByText('Approved by ana.', { exact: true })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Back to reviews' }).click();
  await page.getByRole('link', { name: 'Show the total' }).click();
  await expect(
    page.getByText('Approved by konstantin-papadopoulos. It still needs other approvals.'),
  ).toBeVisible();

  // One that is taken back is gone after the next reading.
  await github({ do: 'change', number: 1, values: { reviews: [], updatedAt: daysAgo(0) } });
  await page.getByRole('link', { name: 'Back to reviews' }).click();
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(row(page, 'Cache prices')).not.toContainText('Approved');
});
