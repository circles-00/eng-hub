import { expect } from '@playwright/test';
import { expectAccessible, openSection } from './app';
import { daysAgo, type Forge, openReviews, setupProjectAndMachine, test } from './forges';

async function addSamples(github: Forge, gitlab: Forge) {
  await github({ do: 'set', values: { teams: { 'northwind/payments-platform': ['sam', 'ana'] } } });
  const request = (days: number, reviewer = 'sam') => ({ at: daysAgo(days), reviewer });
  const storefront = 'northwind/storefront';
  await github({
    do: 'add',
    change: {
      number: 1284,
      repository: storefront,
      title: 'Retry failed refunds instead of dropping them',
      createdAt: daysAgo(3),
      checks: 'failed',
    },
    request: request(2, 'northwind/payments-platform'),
  });
  await github({
    do: 'add',
    change: {
      number: 1290,
      repository: storefront,
      title:
        'Move the checkout address form to the shared address component so that every country gets the right fields in the right order',
      author: 'konstantin-papadopoulos',
      createdAt: daysAgo(1),
      checks: 'running',
      draft: true,
    },
    request: request(1),
  });
  await gitlab({
    do: 'add',
    change: {
      number: 77,
      repository: 'company/mobile/ios-app',
      title: 'Show the order total before paying',
      author: 'marta',
      createdAt: daysAgo(45),
    },
    request: request(40),
  });
  await github({
    do: 'add',
    change: {
      number: 1279,
      repository: storefront,
      title: 'Cache product prices for a minute',
      author: 'sam',
      createdAt: daysAgo(6),
      checks: 'none',
    },
  });
}

test('reviews from both forges are listed, hidden and brought back', async ({
  app: { page },
  github,
  gitlab,
  connected,
  hasTouch,
}) => {
  await addSamples(github, gitlab);
  expect(connected.github).not.toBe('');
  await openReviews(page);
  const tablist = page.getByRole('tablist', { name: 'Changes' });
  expect(await tablist.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  const listBox = await tablist.boundingBox();
  expect(listBox).not.toBeNull();
  for (const tab of await tablist.getByRole('tab').all()) {
    const box = await tab.boundingBox();
    expect(box).not.toBeNull();
    if (box && listBox) {
      expect(box.x + box.width).toBeLessThanOrEqual(listBox.x + listBox.width + 0.5);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  }
  const list = page.getByRole('list', { name: 'Changes', exact: true });
  await expect(list.getByRole('heading')).toHaveText([
    'northwind/storefront 2',
    'company/mobile/ios-app 1',
  ]);
  const refunds = list.getByRole('listitem').filter({ hasText: /^.*Retry failed refunds/ });
  await expect(refunds.last()).toContainText('Asked: northwind/payments-platform');
  await expect(refunds.last()).toContainText('Checks failed');
  await expect(page.getByRole('tab', { name: 'Mine' })).toContainText('1');
  await expectAccessible(page);

  await page.getByText('Show drafts (1)').click();
  await expect(page.getByText('Move the checkout address form')).toBeHidden();

  await page.getByRole('button', { name: 'Select', exact: true }).click();
  if (hasTouch) {
    const selectAll = page.locator('label', {
      has: page.getByRole('checkbox', { name: 'Select all in company/mobile/ios-app' }),
    });
    const box = await selectAll.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  }
  await page.getByLabel('Select those older than').selectOption('1 month');
  const bar = page.getByRole('region', { name: 'Selected changes' });
  await expect(bar).toContainText('1 selected');
  await list.locator('label', { hasText: 'Retry failed refunds' }).last().click();
  await expect(bar).toContainText('2 selected');
  await list.locator('label', { hasText: 'Retry failed refunds' }).last().click();
  await expectAccessible(page);
  await bar.getByRole('button', { name: 'Hide' }).click();
  await expect(page.getByText('1 change hidden, only here')).toBeVisible();
  await expect(list.getByText('Show the order total')).toBeHidden();

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(list.getByText('Show the order total')).toBeVisible();

  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select all in company/mobile/ios-app' }).check();
  await bar.getByRole('button', { name: 'Hide' }).click();
  await page.getByRole('tab', { name: 'Hidden' }).click();
  await expect(list.getByText('Show the order total')).toBeVisible();
  await gitlab({ do: 'request', number: 77, request: { at: new Date().toISOString() } });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('Nothing is hidden')).toBeVisible();
  await page.getByRole('tab', { name: 'To review' }).click();
  await expect(list.getByText('Asked again')).toBeVisible();
});

test('the list follows the chosen author and order, also inside a review', async ({
  app: { page },
  github,
  gitlab,
  connected,
}) => {
  await addSamples(github, gitlab);
  expect(connected.github).not.toBe('');
  await openReviews(page);
  const list = page.getByRole('list', { name: 'Changes', exact: true });
  const projects = list.getByRole('heading');
  await expect(projects).toHaveText(['northwind/storefront 2', 'company/mobile/ios-app 1']);
  await page.getByLabel('Order').selectOption('Oldest first');
  await expect(projects).toHaveText(['company/mobile/ios-app 1', 'northwind/storefront 2']);
  await page.getByLabel('Author').selectOption('marta (1)');
  await expect(projects).toHaveText(['company/mobile/ios-app 1']);
  await expectAccessible(page);

  await page.reload();
  await expect(projects).toHaveText(['company/mobile/ios-app 1']);
  await list.getByText('Show the order total').click();
  await expect(page.getByText('1 of 1')).toBeVisible();
  await page.getByRole('link', { name: 'Back to reviews' }).click();
  await page.getByRole('tab', { name: 'Mine' }).click();
  await expect(page.getByText('Nothing to show by marta')).toBeVisible();
  await page.getByRole('button', { name: 'Show all authors' }).click();
  await expect(list.getByText('Cache product prices')).toBeVisible();
  await page.getByRole('tab', { name: 'To review' }).click();
  await list.getByText('Show the order total').click();
  await expect(page.getByText('1 of 3')).toBeVisible();
});

test('shift selects a range', async ({ app: { page }, github, connected, hasTouch }) => {
  expect(connected.github).not.toBe('');
  for (const number of [1, 2, 3, 4]) {
    await github({
      do: 'add',
      change: { number, title: `Number ${number}` },
      request: { at: daysAgo(9 - number) },
    });
  }
  await openReviews(page);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const row = (name: string) => page.locator('label').filter({ hasText: name }).last();
  await row('Number 1').click();
  await row('Number 3').click({ modifiers: hasTouch ? [] : ['Shift'] });
  await expect(page.getByRole('region', { name: 'Selected changes' })).toContainText(
    hasTouch ? '2 selected' : '3 selected',
  );
});

test('a repository is added from the list, edited and removed', async ({
  app: { page },
  github,
  gitlab,
  connected,
}) => {
  await addSamples(github, gitlab);
  expect(connected.github).not.toBe('');
  await openSection(page, 'Projects');
  await page.getByRole('button', { name: 'Add project' }).click();
  const add = page.getByRole('dialog', { name: 'Add project' });
  await expect(add.getByText(/^Choose one of \d+, or type to search/)).toBeVisible();
  await expect(add.locator('option[value="northwind/storefront"]')).toBeAttached();
  await add.getByLabel('Repository').fill('nowhere');
  await add.getByRole('button', { name: 'Add project' }).click();
  await expect(add.getByText('Write it as owner/name')).toBeVisible();
  await add.getByLabel('Repository').fill('northwind/nowhere');
  await add.getByRole('button', { name: 'Add project' }).click();
  await expect(add.getByRole('alert')).toBeVisible();
  await expectAccessible(page);
  await add.getByRole('button', { name: 'Cancel' }).click();

  await openReviews(page);
  await page.getByRole('button', { name: 'Add as project: northwind/storefront' }).click();
  await expect(
    page.getByRole('button', { name: 'Add as project: northwind/storefront' }),
  ).toBeHidden();
  await page.getByRole('tab', { name: 'All open' }).click();
  await expect(page.getByText('Cache product prices')).toBeVisible();

  await openSection(page, 'Projects');
  await page.getByRole('button', { name: 'Edit northwind/storefront' }).click();
  await page.getByLabel('Base branch').fill('develop');
  await page.getByRole('button', { name: 'Save project' }).click();
  await expect(page.getByRole('list', { name: 'Projects' })).toContainText('develop');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Remove northwind/storefront' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove project' }).click();
  await expect(page.getByText('No projects yet')).toBeVisible();
});

test('a connection is checked, and a forge that fails keeps the list', async ({
  app: { page },
  github,
  gitlab,
  connected,
}) => {
  await addSamples(github, gitlab);
  expect(connected.gitlab).not.toBe('');
  await page.reload();
  await openSection(page, 'Connections');
  await page.getByRole('button', { name: 'Check Work GitHub' }).click();
  await expect(page.getByText('Signed in as sam, checked just now')).toBeVisible();
  await openReviews(page);
  await expect(page.getByText('Show the order total')).toBeVisible();

  await gitlab({ do: 'set', values: { outage: 'token_refused' } });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('Company GitLab could not be read')).toBeVisible();
  await expect(page.getByText('It may have expired')).toBeVisible();
  await expect(page.getByText('Show the order total')).toBeVisible();
  await openSection(page, 'Connections');
  await page.getByRole('button', { name: 'Check Company GitLab' }).click();
  await expect(page.getByText('Company GitLab does not work')).toBeVisible();
  await expect(page.getByText('Check failed just now')).toBeVisible();
});

test('without projects the page says so, and a repository is chosen from a list', async ({
  app: { page },
  connected,
}) => {
  expect(connected.github).not.toBe('');
  await openReviews(page);
  await expect(page.getByText('No projects here yet')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('main').getByRole('link', { name: 'Go to Projects' }).click();
  await page.getByRole('button', { name: 'Add project' }).first().click();
  const add = page.getByRole('dialog', { name: 'Add project' });
  await expect(add.getByText(/^Choose one of \d+, or type to search/)).toBeVisible();
  await expect(add.getByText("can't see any repositories here")).toBeHidden();
  const name = await add.locator('datalist option').first().getAttribute('value');
  await add.getByLabel('Repository').fill(name ?? '');
  await add.getByRole('button', { name: 'Add project' }).click();
  await expect(page.getByRole('list', { name: 'Projects' })).toContainText(name ?? '');
});

test('the repositories of an organization are listed once it is named', async ({
  app: { page },
  connected,
  github,
}) => {
  expect(connected.github).not.toBe('');
  await github({ do: 'set', values: { listsOrganizations: false } });
  await openSection(page, 'Projects');
  await page.getByRole('button', { name: 'Add project' }).first().click();
  const add = page.getByRole('dialog', { name: 'Add project' });
  await expect(add.getByText('Nothing listed. Enter your organization above.')).toBeVisible();
  await add.getByLabel('Organization').fill('https://github.com/acme');
  await expect(add.getByText(/^Choose one of \d+, or type to search/)).toBeVisible();
  await expect(add.locator('option[value="acme/web"]')).toBeAttached();
  await expectAccessible(page);
  await page.route('**/repositories?owner=empty', (route) =>
    route.fulfill({ json: { repositories: [] } }),
  );
  await add.getByLabel('Organization').fill('empty');
  await expect(add.getByText("can't see any repositories here")).toBeVisible();
  await add.getByRole('link', { name: 'Go to Connections' }).click();
  await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible();
});

test('conflicts and requested changes stand out in the list and in the change', async ({
  app: { page },
  github,
  connected,
}) => {
  expect(connected.github).not.toBe('');
  const mine = { repository: 'northwind/storefront', author: 'sam', createdAt: daysAgo(2) };
  const reviews = [{ author: 'marta', verdict: 'request_changes' as const, commit: 'abc' }];
  await github({
    do: 'add',
    change: { ...mine, number: 1, title: 'Retry refunds', conflicts: true, reviews },
  });
  await github({
    do: 'add',
    change: { ...mine, number: 2, title: 'Cache prices', reviews },
    request: { at: daysAgo(1), reviewer: 'marta' },
  });
  await github({ do: 'add', change: { ...mine, number: 3, title: 'Tidy the footer' } });
  await openReviews(page);
  await page.getByRole('tab', { name: 'Mine' }).click();
  const row = (title: string) => page.getByRole('listitem').filter({ hasText: title }).last();
  await expect(row('Retry refunds')).toContainText('Conflicts');
  await expect(row('Retry refunds')).toContainText('Changes requested');
  await expect(row('Cache prices')).toContainText('Re-review requested');
  await expect(row('Cache prices')).not.toContainText('Changes requested');
  await expect(row('Tidy the footer')).not.toContainText(/Conflicts|requested/);
  await expectAccessible(page);

  await page.getByRole('link', { name: 'Retry refunds' }).click();
  await expect(
    page.getByText('Conflicts with main. marta requested changes and has not been asked'),
  ).toBeVisible();
  await expectAccessible(page);
});

test('conflicts are fixed from the list, by one agent, and the change tells how', async ({
  app: { page },
  github,
  call,
  connected,
  hasTouch,
}) => {
  const name = 'feature/retry-refunds';
  const change = {
    number: 1284,
    repository: 'northwind/storefront',
    title: 'Retry failed refunds instead of dropping them',
    sourceBranch: name,
    conflicts: true,
  };
  await github({ do: 'add', change, request: { at: daysAgo(2) } });
  await openReviews(page);
  const row = page.getByRole('listitem').filter({ hasText: change.title }).last();
  const fix = page.getByRole('button', { name: `Fix conflicts: ${change.title}` });
  if (hasTouch) expect((await fix.boundingBox())?.height).toBeGreaterThanOrEqual(44);

  // It says what is missing, and leads there.
  await fix.click();
  const dialog = page.getByRole('dialog', { name: 'Fix conflicts with an agent' });
  await expect(dialog.getByRole('link', { name: 'Add a project first' })).toBeVisible();
  expect(new URL(page.url()).pathname).toMatch(/\/reviews$/);
  await page.keyboard.press('Escape');
  await expect(fix).toBeFocused();
  await setupProjectAndMachine({ github, call, connected });
  await page.reload();

  const folder = '/home/sam/storefront-retry';
  await github({
    do: 'branch',
    name,
    folder,
    blocked: { kind: 'uncommitted', folder, count: 1, files: ['src/refunds.ts'] },
  });
  await fix.focus();
  await page.keyboard.press('Enter');
  const refusal = dialog.getByText(`${folder} on laptop has the branch ${name}`);
  await expect(refusal).toBeInViewport({ ratio: 1 });
  const start = dialog.getByRole('button', { name: 'Start agent' });
  await expect(start).toBeDisabled();
  await expectAccessible(page);
  await github({ do: 'branch', name });
  await dialog.getByRole('button', { name: 'Look again' }).click();
  await expect(dialog).toContainText(`It works in ${folder}`);
  await expect(dialog.getByRole('link', { name: 'default conflict rules' })).toBeVisible();
  await expect(dialog).toContainText('It is told not to push');
  await dialog.getByLabel('Tool').selectOption('codex');
  await expect(dialog.getByRole('option', { name: 'Decide by itself' })).toHaveCount(0);
  await dialog.getByLabel('Tool').selectOption('claude');
  await expect(dialog.getByRole('option', { name: 'Decide by itself' })).toHaveCount(1);
  await expect(dialog.getByLabel('Prompt')).toHaveValue(/Merge “origin\/main” into it/);
  await expectAccessible(page);
  await start.click();
  await expect(page).toHaveURL(/\/agents\/[^/?]+(\?from=.+)?$/);
  const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  await expect
    .poll(() => github({ do: 'agent_told', id }))
    .toMatchObject({ launch: { folder }, prompts: [expect.stringContaining('Rules for fixing')] });

  // On a phone, an agent has the screen for itself.
  const reviews = `/w/${connected.workspaceId}/reviews`;
  await page.goto(reviews);
  await expect(row.getByRole('link', { name: 'Fixing conflicts' })).toBeVisible();
  await expect(fix).toBeHidden();
  await page.getByRole('link', { name: change.title }).click();
  const result = page.getByRole('region', { name: 'Conflict fix' });

  // Back returns to the change as it was, with the list it was opened from.
  await expect(result).toBeVisible();
  const opened = page.url();
  const isNarrow = (page.viewportSize()?.width ?? 0) < 1024;
  await result.getByRole('link', { name: 'Local changes' }).click();
  await expect(page).toHaveURL(new RegExp(`/agents/${id}\\?`));
  // There, the changes have a screen of their own.
  if (isNarrow) await page.getByRole('link', { name: 'Back to the agent' }).click();
  // The change it works on is told with the rest about it, and not in the header.
  await expect(page.getByRole('link', { name: 'Its change' })).toHaveCount(0);
  await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'About this agent' }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Its change' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(opened);
  await expect(result).toContainText('Its summary appears here once it is done');

  const text = '## Conflict summary\n\n- `src/refunds.ts`: kept the retry **and** the new limit.';
  await github({ do: 'agent_says', id, items: [{ id: 'end', kind: 'answer', text }] });
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  await expect(result).toContainText('kept the retry and the new limit');
  await expect(result).toContainText('Merge committed');
  await expect(result).toContainText('The merge is only on laptop');
  await expect(result).toContainText(`git -C ${folder} push origin ${name}`);
  await expectAccessible(page);

  // What git says counts, whatever the agent wrote.
  await github({
    do: 'branch',
    name,
    merge: { isMerged: false, unmerged: ['src/a.ts'], isUnfinished: true },
  });
  await page.reload();
  await expect(result).toContainText('Merge not committed');
  await expect(result).toContainText('Conflicts left in the files src/a.ts');

  // One that never began has no good news, and long warnings fit on the screen.
  await github({ do: 'branch', name, merge: { isMerged: false, keepsCommits: false } });
  await page.reload();
  await expect(result).toContainText('Not merged');
  await expect(result).not.toContainText('No conflict left');
  const warning = result.getByText('Earlier commits of the branch were rewritten');
  const width = await warning.evaluate((mark) => mark.scrollWidth - mark.clientWidth);
  expect(width).toBeLessThanOrEqual(0);
  await expectAccessible(page);

  // Once it is pushed, the forge says so and the button goes.
  await github({ do: 'change', number: 1284, values: { conflicts: false } });
  await page.goto(reviews);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(row.getByText('Conflicts', { exact: true })).toBeHidden();
  await expect(row.getByRole('link', { name: /Agent/ })).toBeHidden();
});

test('a change from a fork says why no agent can fix it, and offers nothing in vain', async ({
  app: { page },
  github,
  connected,
}) => {
  expect(connected.github).not.toBe('');
  const change = { number: 9, repository: 'northwind/storefront', title: 'From afar' };
  await github({
    do: 'add',
    change: { ...change, conflicts: true, fromFork: true },
    request: { at: daysAgo(2) },
  });
  await openReviews(page);
  await page.getByRole('button', { name: 'Fix conflicts: From afar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Fix conflicts with an agent' });
  await expect(dialog).toContainText('is in a fork');
  await expect(dialog.getByRole('button', { name: 'Try again' })).toBeHidden();
});
