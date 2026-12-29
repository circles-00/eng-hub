import { expect, type Page } from '@playwright/test';
import { expectAccessible, openSection } from './app';
import { daysAgo, type Forge, openReviews, setupProjectAndMachine, test } from './forges';

const storefront = 'northwind/storefront';
const branch = 'feature/retry-refunds';
const title = 'Retry failed refunds instead of dropping them';
const line = (at: number) =>
  ({ kind: 'lines', path: 'src/total.ts', side: 'new', start: at, end: at }) as const;

async function addMine(github: Forge) {
  const by = { repository: storefront, author: 'sam' };
  await github({
    do: 'add',
    change: {
      ...{ ...by, number: 1284, title, sourceBranch: branch, createdAt: daysAgo(6) },
      reviews: [
        { author: 'marta', verdict: 'request_changes', commit: 'abc' },
        { author: 'konstantin-papadopoulos', verdict: 'approve', commit: 'abc' },
      ],
      commits: [
        { subject: 'Retry refunds', authoredAt: daysAgo(5), isMerge: false },
        { subject: 'Merge branch main', authoredAt: daysAgo(1), isMerge: true },
      ],
    },
    notes: [
      { place: line(2), body: 'This was answered with a commit.', at: daysAgo(5.5) },
      {
        ...{ place: line(2), author: 'marta', at: daysAgo(3) },
        body: 'What happens when `items` is empty? The total should be 0, and the receipt must not be sent. The old code returned early here, and support had many questions about empty receipts last year.',
      },
      {
        ...{ place: { kind: 'change' }, author: 'konstantin-papadopoulos', at: daysAgo(2) },
        body: 'Please add a line to the changelog.',
      },
      { place: line(2), body: 'Settled between us.', at: daysAgo(2), resolved: true },
    ],
  });
  await github({
    do: 'add',
    change: {
      ...{ ...by, number: 1279, title: 'Cache product prices for a minute' },
      ...{ createdAt: daysAgo(2) },
      reviews: [{ author: 'ana', verdict: 'approve', commit: 'def' }],
    },
  });
}

const row = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ hasText: name }).last();

test('comments on my change are found under Mine and fixed by one agent on its branch', async ({
  app: { page },
  github,
  call,
  connected,
  hasTouch,
}) => {
  await addMine(github);
  await setupProjectAndMachine({ github, call, connected });
  await openReviews(page);
  await page.getByRole('tab', { name: 'Mine' }).click();

  // What waits, what is approved, and the way to the forge, in a new tab and beside the row.
  const waiting = row(page, title);
  await expect(waiting).toContainText('2 unresolved');
  await expect(waiting).toContainText('Changes requested');
  const approved = row(page, 'Cache product prices');
  await expect(approved).toContainText('Approved');
  await expect(approved).not.toContainText('unresolved');
  const out = waiting.getByRole('link', { name: /^Open on GitHub/ });
  await expect(out).toHaveAttribute('target', '_blank');
  await expect(out).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(out).toHaveAttribute('href', /^https:/);
  if (hasTouch) expect((await out.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await expectAccessible(page);
  await page.getByLabel('Only with unresolved comments (1)').check();
  await expect(page.getByRole('link', { name: 'Cache product prices for a minute' })).toBeHidden();
  await expect(page.getByRole('link', { name: title })).toBeVisible();

  await page.getByRole('link', { name: title }).click();
  const list = page.getByRole('region', { name: 'Unresolved comments' });
  await expect(list).toContainText('2 unresolved comments');
  await expect(list).toBeInViewport();
  await expect(list).not.toContainText('Settled between us');
  await expect(list).not.toContainText('This was answered');
  await expect(page.getByText(/Approved by konstantin-papadopoulos/)).toBeVisible();
  await expect(page.getByRole('link', { name: /^Open on GitHub/ }).first()).toBeVisible();
  await expectAccessible(page);

  // One leads to its place in the code, where it says the same.
  await list.getByRole('button', { name: /What happens when items is empty/ }).click();
  const place = page.getByRole('list', { name: 'Discussion on Line 2' }).last();
  await expect(place).toBeInViewport();
  const isNarrow = (page.viewportSize()?.width ?? 0) < 1024;
  const note = place.locator('xpath=..');
  await expect(note.getByText('Unresolved', { exact: true })).toBeVisible();
  await expect(note.getByRole('button', { name: 'Fix with AI' })).toBeVisible();
  await expectAccessible(page);
  if (isNarrow) await page.getByRole('link', { name: 'Back to the overview' }).click();
  else await page.reload();

  // Put away without code, and taken back.
  const changelog = list.getByRole('listitem').filter({ hasText: 'changelog' });
  await changelog.getByRole('button', { name: 'Mark as handled' }).click();
  await expect(list).toContainText('1 unresolved comment');
  await expect(page.getByText('1 unresolved', { exact: true })).toBeVisible();
  await list.getByText('Marked as handled (1)').click();
  await list.getByRole('button', { name: 'Undo' }).click();
  await expect(list).toContainText('2 unresolved comments');

  // From a comment to an agent in two presses.
  const folder = '/home/sam/storefront-retry';
  await github({ do: 'branch', name: branch, folder, ahead: 2 });
  const comment = list.getByRole('listitem').filter({ hasText: 'What happens' });
  await comment.getByRole('button', { name: 'Fix with AI' }).click();
  const dialog = page.getByRole('dialog', { name: 'Fix comments with an agent' });
  await expect(dialog).toContainText(`It works in ${folder}, which has the branch ${branch}.`);
  await expect(dialog).toContainText('2 commits that are not pushed yet, which stay');
  await expect(dialog).toContainText('It is told not to push');
  await expect(dialog.getByLabel('Prompt')).toHaveValue(/> marta: What happens when/);
  await expect(dialog.getByLabel('Commit & push')).toHaveValue('commit_only');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Start agent' }).click();
  await expect(page).toHaveURL(/\/agents\/[^/?]+(\?from=.+)?$/);
  const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  const told = () => github({ do: 'agent_told', id });
  await expect.poll(told).toMatchObject({
    launch: { folder, staysLocal: true },
    prompts: [expect.stringMatching(/What happens when[\s\S]*Do not push/)],
  });

  // The change says who is on what, and the other comment goes to the same agent.
  await page.goto(`/w/${connected.workspaceId}/reviews?list=mine`);
  await page.getByRole('link', { name: title }).click();
  await expect(comment.getByRole('link', { name: 'Fixing comments' })).toBeVisible();
  const result = page.getByRole('region', { name: 'Comment fix' });
  await expect(result).toContainText('What it did appears here once it is done');
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  await expect(result).toContainText('Commits not pushed');
  await expect(result).toContainText(`git -C ${folder} push origin ${branch}`);
  await expect(result.getByRole('link', { name: 'Local changes' })).toBeVisible();
  await expectAccessible(page);
  await changelog.getByRole('button', { name: 'Fix with AI' }).click();
  await expect(dialog).toContainText('An agent works on this branch already');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Send to the agent' }).click();
  await expect(page).toHaveURL(new RegExp(`/agents/${id}`));
  await expect
    .poll(told)
    .toMatchObject({ prompts: [expect.anything(), expect.stringContaining('to the changelog')] });

  // Pushed, and read again.
  await github({
    do: 'change',
    number: 1284,
    values: {
      commits: [{ subject: 'Handle no items', authoredAt: daysAgo(0), isMerge: false }],
      updatedAt: daysAgo(0),
    },
  });
  await page.goto(`/w/${connected.workspaceId}/reviews?list=mine`);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('No unresolved comments')).toBeVisible();
  await page.getByRole('button', { name: 'Show all your changes' }).click();
  await expect(waiting).not.toContainText('unresolved');
});

test('several comments go to one agent, also from Today, and a refusal says why', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await addMine(github);
  await setupProjectAndMachine({ github, call, connected });
  await openReviews(page);
  await page.getByRole('tab', { name: 'Mine' }).click();
  await expect(row(page, title)).toContainText('2 unresolved');
  await openSection(page, 'Today');
  await expect(row(page, title)).toContainText('2 unresolved comments');
  await expect(row(page, title).getByRole('button', { name: 'Fix with AI' })).toBeVisible();
  await page.getByRole('link', { name: title }).click();

  const list = page.getByRole('region', { name: 'Unresolved comments' });
  await expect(list.getByRole('button', { name: 'Fix all 2 with AI' })).toBeVisible();
  await list.getByRole('checkbox', { name: /by marta/ }).check();
  await expect(list.getByRole('button', { name: 'Fix 1 chosen with AI' })).toBeVisible();
  await list.getByRole('checkbox', { name: /by konstantin/ }).check();
  const folder = '/home/sam/storefront';
  await github({
    do: 'branch',
    name: branch,
    blocked: { kind: 'uncommitted', folder, count: 1, files: ['src/total.ts'] },
  });
  await list.getByRole('button', { name: 'Fix 2 chosen with AI' }).click();
  const dialog = page.getByRole('dialog', { name: 'Fix comments with an agent' });
  await expect(dialog).toContainText('uncommitted changes in 1 file');
  await expect(dialog.getByRole('button', { name: 'Start agent' })).toBeDisabled();
  await github({ do: 'branch', name: branch });
  await dialog.getByRole('button', { name: 'Look again' }).click();
  await expect(dialog).toContainText('It works in a new worktree on the branch');
  await dialog.getByLabel('Commit & push').selectOption('auto_pr');
  await expect(dialog).toContainText('pushes to the branch without asking you');
  await dialog.getByRole('button', { name: 'Start agent' }).click();
  await expect(page).toHaveURL(/\/agents\/[^/?]+(\?from=.+)?$/);
  const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  await expect
    .poll(() => github({ do: 'agent_told', id }))
    .toMatchObject({
      launch: { staysLocal: false },
      prompts: [expect.stringMatching(/^Fix 2 review comments[\s\S]*never open another/)],
    });
  await page.goto(`/w/${connected.workspaceId}`);
  // There is a row for the agent too.
  await expect(page.getByRole('link', { name: 'Fixing comments' })).toBeVisible();
});
