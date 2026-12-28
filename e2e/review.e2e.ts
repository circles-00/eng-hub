import { expect, type Locator, type Page } from '@playwright/test';
import { worldFile } from '../packages/testing/src/fakes/forge-world';
import { expectAccessible } from './app';
import { daysAgo, type Forge, openReviews, test } from './forges';

const retryPath = 'src/refunds/retry.ts';
const retryPatch = [
  '@@ -8,9 +8,12 @@ export async function refund(orderId: string) {',
  '   const order = await db.orders.find(orderId);',
  '   const amount = order.total - order.refunded;',
  '   if (amount <= 0) return;',
  '-  await sendRefund(order.paymentId, amount);',
  '+  for (let attempt = 1; attempt <= 5; attempt += 1) {',
  '+    const result = await sendRefund(order.paymentId, amount);',
  '+    if (result.status !== "timeout") return;',
  '+  }',
  ' }',
  ' ',
  ' export function isRefundable(order: Order) {',
  '   return order.status === "paid";',
  ' }',
].join('\n');
const docsPatch = '@@ -1,2 +1,2 @@\n # Refunds\n-Sent once.\n+Sent up to five times.';

const files = [worldFile(retryPath, retryPatch), worldFile('docs/refunds.md', docsPatch)];
const onRetry = (start: number, end = start) =>
  ({ kind: 'lines', path: retryPath, side: 'new', start, end }) as const;

async function addRefunds(forge: Forge) {
  await forge({
    do: 'add',
    change: {
      number: 1284,
      repository: 'northwind/storefront',
      title: 'Retry failed refunds',
      description: 'They were **lost** before.',
      files,
    },
    request: { at: daysAgo(2) },
    notes: [{ place: onRetry(14), body: 'What if it never answers?', author: 'marta' }],
  });
}

/** Opens the change from the list, as the user does. */
async function openReview(page: Page) {
  await openReviews(page);
  await page.getByRole('link', { name: 'Retry failed refunds' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Retry failed refunds' })).toBeVisible();
  await expect(page.getByText('They were lost before.')).toBeVisible();
}

const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;

const openFile = (page: Page, name: string) =>
  page.getByRole('list', { name: 'Files' }).getByRole('button', { name }).click();

const bar = (page: Page) => page.getByRole('region', { name: 'Review', exact: true });

const line = (page: Page, number: number) =>
  page.getByRole('button', { name: `Comment on line ${number}`, exact: true });

/** Drags over lines: with the mouse, or after holding a finger still on the first. */
async function dragLines(page: Page, from: Locator, to: Locator, touch: boolean) {
  await to.scrollIntoViewIfNeeded();
  const [start, end] = [await from.boundingBox(), await to.boundingBox()];
  if (!start || !end) throw new Error('These lines are not on the screen');
  const first = { x: start.x + 20, y: start.y + 8 };
  const last = { x: end.x + 20, y: end.y + 8 };
  if (!touch) {
    await page.mouse.move(first.x, first.y);
    await page.mouse.down();
    await page.mouse.move(last.x, last.y, { steps: 4 });
    await page.mouse.up();
    return;
  }
  const session = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: (typeof first)[]) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', [first]);
  await expect(page.locator('[data-selected]')).toHaveCount(1);
  await send('touchMove', [{ x: last.x, y: (first.y + last.y) / 2 }]);
  await send('touchMove', [last]);
  await send('touchEnd', []);
}

test('a change is reviewed by hand and with findings, and posted as one review', async ({
  app: { page },
  github,
  connected,
  hasTouch,
}) => {
  await addRefunds(github);
  expect(connected.github).not.toBe('');
  await openReview(page);
  await github({
    do: 'find',
    number: 1284,
    findings: [
      {
        place: onRetry(12, 14),
        text: 'A refund can be paid twice',
        explanation: 'The provider may still carry out the first one.',
      },
      { place: { kind: 'file', path: 'docs/refunds.md' }, severity: 'nit', text: 'Say how long' },
    ],
  });
  await page.reload();
  await expect(bar(page)).toContainText('0 accepted, 0 dismissed, 2 undecided');
  await expectAccessible(page);

  // Deciding goes on to the next finding, and doing it again takes it back.
  await bar(page).getByRole('button', { name: 'Next finding' }).click();
  await expect(page.getByText('The provider may still carry out')).toBeVisible();
  await expect(page.getByText('What if it never answers?').first()).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(bar(page)).toContainText('1 accepted, 0 dismissed, 1 undecided');
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(bar(page)).toContainText('1 accepted, 1 dismissed, 0 undecided');

  // A dismissed finding leaves the code, and can be brought back from its own tab.
  const code = page.getByRole('region', { name: /^Changes/ });
  await expect(code.getByText('Say how long')).toBeHidden();
  if (isNarrow(page)) await page.getByRole('link', { name: 'Back to the overview' }).click();
  await page.getByRole('tab', { name: 'Dismissed 1' }).click();
  const dismissed = page.getByRole('list', { name: 'Dismissed comments' });
  await expect(dismissed).toContainText('refunds.md, whole file');
  await expect(dismissed).toContainText('Comment to post if you accept it');
  await expect(dismissed.getByText('[nit]')).toBeVisible();
  await expectAccessible(page);
  await dismissed.getByRole('button', { name: 'Undo dismiss' }).click();
  await expect(bar(page)).toContainText('1 accepted, 0 dismissed, 1 undecided');
  await expect(page.getByText('Nothing dismissed')).toBeVisible();

  // A comment on one line, and one on several.
  await openFile(page, 'retry.ts');
  if (hasTouch) await page.getByText('if (amount <= 0) return;').tap();
  else await line(page, 10).click();
  await page.getByRole('textbox', { name: 'Comment on line 10' }).fill('Log this?');
  await page.getByRole('button', { name: 'Save comment' }).click();
  await expect(page.getByText('Not posted yet').first()).toBeVisible();
  await dragLines(page, line(page, 16), line(page, 18), hasTouch);
  await page.getByRole('textbox', { name: 'Comment on lines 16 to 18' }).fill('Not used any more');
  await page.getByRole('button', { name: 'Save comment' }).click();
  await expect(bar(page)).toContainText('3 accepted');

  await page.getByRole('switch', { name: 'Viewed' }).or(page.getByLabel('Viewed')).first().click();

  // Everything is on the hub, so it is the same after reloading, and on another device.
  await page.reload();
  await expect(bar(page)).toContainText('3 accepted, 0 dismissed, 1 undecided');
  await bar(page).getByRole('link', { name: 'Review and submit' }).click();
  await expect(page.getByText('1 finding is undecided and will not be posted')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Edit' }).nth(0).click();
  await page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Should this be logged?');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Should this be logged?')).toBeVisible();
  await page.getByLabel('Your verdict').selectOption('Ask for changes');
  const post = page.getByRole('button', { name: 'Ask for changes and post 3 comments' });
  await expect(post).toBeDisabled();
  await page.getByLabel('Summary').fill('Please look at the double refund.');
  await post.click();
  await expect(
    page.getByText('Posted 3 comments to northwind/storefront #1284 on GitHub'),
  ).toBeVisible();
  await expectAccessible(page);

  const { notes, verdicts } = (await github({ do: 'published', number: 1284 })) as Published;
  expect(verdicts).toEqual(['request_changes']);
  expect(notes.map(({ body }) => body).toSorted()).toEqual([
    'A refund can be paid twice',
    'Not used any more',
    'Please look at the double refund.',
    'Should this be logged?',
  ]);
  expect(notes.find(({ body }) => body === 'Not used any more')?.place).toEqual(onRetry(16, 18));
});

interface Published {
  notes: { body: string; place: unknown }[];
  verdicts: string[];
}

test('what is being typed is still there after leaving, and unchanged lines can be shown', async ({
  app: { page },
  github,
  connected,
}) => {
  const { headCommit } = (await github({
    do: 'add',
    change: { number: 7, repository: 'northwind/storefront', title: 'Retry failed refunds' },
  })) as { headCommit: string };
  await github({
    do: 'change',
    number: 7,
    values: { files, description: 'They were lost before.' },
  });
  const text = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join('\n');
  await github({
    do: 'file',
    repository: 'northwind/storefront',
    commit: headCommit,
    path: retryPath,
    text,
  });
  await github({ do: 'request', number: 7, request: { at: daysAgo(1) } });
  expect(connected.github).not.toBe('');
  await openReview(page);
  if (isNarrow(page)) await openFile(page, 'retry.ts');

  await page.getByRole('button', { name: 'Show 7 lines' }).click();
  await expect(page.getByText('line 7', { exact: true })).toBeVisible();

  await line(page, 9).click();
  await page.getByRole('textbox', { name: 'Comment on line 9' }).fill('Half a thou');
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Comment on line 9' })).toHaveValue('Half a thou');

  // The hub refuses, and the text stays.
  await page.route('**/remarks', (route) => route.abort());
  await page.getByRole('button', { name: 'Save comment' }).click();
  await expect(page.getByText("The hub didn't answer")).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Comment on line 9' })).toHaveValue('Half a thou');
  await page.unroute('**/remarks');
  await page.getByRole('button', { name: 'Save comment' }).click();
  await expect(page.getByText('Not posted yet').first()).toBeVisible();

  // Removing asks first.
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Remove comment' }).click();
  await expect(bar(page)).toContainText('No comments to post yet');
});

test('a review that is only partly posted can be continued without repeating anything', async ({
  app: { page },
  gitlab,
  connected,
  call,
}) => {
  await addRefunds(gitlab);
  await openReview(page);
  const [, , workspaceId, , changeId] = new URL(page.url()).pathname.split('/');
  expect(workspaceId).toBe(connected.workspaceId);
  const base = `/api/w/${workspaceId}/changes/${changeId}`;
  const { headCommit } = await call('GET', `${base}?saved=yes`);
  for (const number of [9, 12, 13]) {
    const body = { commit: headCommit, place: onRetry(number), text: `Comment ${number}` };
    await call('POST', `${base}/remarks`, body);
  }
  await page.reload();
  await expect(bar(page)).toContainText('3 comments to post');
  await bar(page).getByRole('link', { name: 'Review and submit' }).click();
  await gitlab({ do: 'lose', after: 2, carriedOut: true });
  await page.getByRole('button', { name: 'Post 3 comments' }).click();
  await expect(page.getByRole('button', { name: 'Post the rest' })).toBeVisible();
  await expectAccessible(page);

  // The review itself points there too.
  await page.getByRole('link', { name: 'Back to the change' }).click();
  await page.getByRole('link', { name: 'See what is left' }).click();
  await page.getByRole('button', { name: 'Post the rest' }).click();
  await expect(page.getByText('Posted 3 comments to northwind/storefront !1284')).toBeVisible();
  const { notes } = (await gitlab({ do: 'published', number: 1284 })) as Published;
  expect(notes.map(({ body }) => body).toSorted()).toEqual([
    'Comment 12',
    'Comment 13',
    'Comment 9',
  ]);
});

test('findings someone else commented on meanwhile are listed and not re-posted', async ({
  app: { page },
  github,
  connected,
  call,
}) => {
  await addRefunds(github);
  expect(connected.github).not.toBe('');
  await openReview(page);
  const [, , workspaceId, , changeId] = new URL(page.url()).pathname.split('/');
  const base = `/api/w/${workspaceId}/changes/${changeId}`;
  await github({
    do: 'find',
    number: 1284,
    findings: [
      { place: onRetry(12, 13), text: 'A refund can be paid twice' },
      { place: onRetry(16, 18), text: 'Check refunded status too' },
      { place: onRetry(10), text: 'Skip zero refunds early' },
    ],
  });
  const opened = await call('GET', `${base}?saved=yes`);
  const byText = (text: string) =>
    (opened.remarks as { id: string; text: string }[]).find((remark) => remark.text === text)?.id;

  // All-skipped: accept only the first finding, then ana comments on those lines meanwhile.
  await call('PATCH', `${base}/remarks/${byText('A refund can be paid twice')}`, {
    decision: 'accepted',
  });
  await page.reload();
  await bar(page).getByRole('link', { name: 'Review and submit' }).click();
  await expect(page.getByRole('button', { name: 'Post 1 comment' })).toBeVisible();
  await github({
    do: 'note',
    number: 1284,
    note: { place: onRetry(12), author: 'ana', body: 'Could this double-charge?' },
  });
  await page.getByRole('button', { name: 'Post 1 comment' }).click();
  await expect(
    page.getByText('Someone else has commented on all of these lines meanwhile.'),
  ).toBeVisible();
  const skippedPanel = page.locator('section', {
    has: page.getByRole('heading', { name: '1 finding left out because someone else commented' }),
  });
  await expect(skippedPanel).toBeVisible();
  await expect(skippedPanel).toContainText('src/refunds/retry.ts, lines 12 to 13');
  await expect(skippedPanel).toContainText('A refund can be paid twice');
  await expect(skippedPanel).toContainText('ana commented on the same lines meanwhile.');
  await expect(skippedPanel.getByRole('link', { name: 'Read that comment' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Post 1 comment' })).toBeHidden();
  await expect(page.getByText('No comments to post')).toBeVisible();
  await expectAccessible(page);
  expect(((await github({ do: 'published', number: 1284 })) as Published).notes).toEqual([]);

  // Partially-skipped: accept two findings, then ana comments on one of them meanwhile.
  await call('PATCH', `${base}/remarks/${byText('Check refunded status too')}`, {
    decision: 'accepted',
  });
  await call('PATCH', `${base}/remarks/${byText('Skip zero refunds early')}`, {
    decision: 'accepted',
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Post 2 comments' })).toBeVisible();
  await github({
    do: 'note',
    number: 1284,
    note: { place: onRetry(10), author: 'ana', body: 'Already checked above?' },
  });
  await page.getByRole('button', { name: 'Post 2 comments' }).click();
  await expect(
    page.getByText('Posted 1 comment to northwind/storefront #1284 on GitHub'),
  ).toBeVisible();
  await expect(skippedPanel).toBeVisible();
  await expect(skippedPanel).toContainText('src/refunds/retry.ts, line 10');
  await expect(skippedPanel).toContainText('Skip zero refunds early');
  await expect(skippedPanel).toContainText('ana commented on the same lines meanwhile.');
  await expect(skippedPanel.getByRole('link', { name: 'Read that comment' })).toBeVisible();
  await expectAccessible(page);
  const { notes } = (await github({ do: 'published', number: 1284 })) as Published;
  expect(notes.map(({ body }) => body)).toEqual(['Check refunded status too']);
});

test('refused comments show their reason inline and can be edited and posted', async ({
  app: { page },
  gitlab,
  connected,
  call,
}) => {
  await addRefunds(gitlab);
  expect(connected.gitlab).not.toBe('');
  await openReview(page);
  const [, , workspaceId, , changeId] = new URL(page.url()).pathname.split('/');
  const base = `/api/w/${workspaceId}/changes/${changeId}`;
  const { headCommit } = await call('GET', `${base}?saved=yes`);
  await call('POST', `${base}/remarks`, {
    commit: headCommit,
    place: onRetry(9),
    text: 'Good cleanup',
  });
  await call('POST', `${base}/remarks`, {
    commit: headCommit,
    place: onRetry(12),
    text: 'Looks good\n/merge',
  });
  await page.reload();
  await bar(page).getByRole('link', { name: 'Review and submit' }).click();
  await page.getByRole('button', { name: 'Post 2 comments' }).click();

  await expect(page.getByText('Some comments contain GitLab commands.')).toBeVisible();
  const reason =
    'A line starts with a slash and a word, which GitLab would run as a command. Reword it.';
  await expect(page.getByText(reason)).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Edit' }).nth(1).click();
  await page.getByRole('textbox', { name: 'Comment', exact: true }).fill('Looks good, ready now');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(reason)).toBeHidden();

  await page.getByRole('button', { name: 'Post 2 comments' }).click();
  await expect(
    page.getByText('Posted 2 comments to northwind/storefront !1284 on GitLab'),
  ).toBeVisible();
  const { notes } = (await gitlab({ do: 'published', number: 1284 })) as Published;
  expect(notes.map(({ body }) => body).toSorted()).toEqual([
    'Good cleanup',
    'Looks good, ready now',
  ]);
});

test('new commits wait until they are asked for, and show what changed', async ({
  app: { page },
  github,
  connected,
}) => {
  await addRefunds(github);
  expect(connected.github).not.toBe('');
  await openReview(page);
  if (isNarrow(page)) await openFile(page, 'refunds.md');
  await page.getByLabel('Viewed').last().click();
  if (isNarrow(page)) await page.getByRole('button', { name: 'Previous file' }).click();
  else await openFile(page, 'retry.ts');
  await line(page, 12).click();
  await page.getByRole('textbox', { name: 'Comment on line 12' }).fill('Is this the right call?');
  await page.getByRole('button', { name: 'Save comment' }).click();
  await expect(bar(page)).toContainText('1 comment to post');
  await bar(page).getByRole('link', { name: 'Review and submit' }).click();
  await expect(page.getByRole('button', { name: 'Post 1 comment' })).toBeVisible();

  const newPatch = retryPatch.replace(
    '    const result = await sendRefund(order.paymentId, amount);',
    '    const result = await sendOnce(order);',
  );
  await github({
    do: 'change',
    number: 1284,
    values: {
      headCommit: 'c'.repeat(40),
      updatedAt: new Date().toISOString(),
      files: [worldFile(retryPath, newPatch), ...files.slice(1)],
    },
  });
  await page.getByRole('button', { name: 'Post 1 comment' }).click();
  await expect(page.getByText('The code changed since you reviewed it.')).toBeVisible();
  await page.getByRole('button', { name: 'Use the new version' }).click();
  await expect(page.getByText('Not posted, because the code changed')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Put it on the whole file' }).click();
  await expect(page.getByRole('button', { name: 'Post 1 comment' })).toBeVisible();

  await page.getByRole('link', { name: 'Back to the change' }).click();
  await expect(page.getByText('1 file is different')).toBeVisible();
  const list = page.getByRole('list', { name: 'Files' });
  await expect(list.getByRole('button', { name: 'retry.ts' })).toContainText('Changed since');
  await expect(list.getByRole('button', { name: 'refunds.md' })).toContainText('Viewed');
  await page.getByRole('button', { name: 'Mark as seen' }).click();
  await expect(page.getByText('1 file is different')).toBeHidden();
});

test('the whole review works from the keyboard, side by side too', async ({
  app: { page },
  github,
  connected,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await addRefunds(github);
  expect(connected.github).not.toBe('');
  await openReview(page);
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Side by side' }).click();
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(line(page, 13)).toBeVisible();

  await page.keyboard.press('j');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('c');
  await page.getByRole('textbox', { name: 'Comment on lines 11 to 12' }).fill('Together');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('textbox')).toBeHidden();
  await expect(bar(page)).toContainText('1 comment to post');

  await page.keyboard.press(']');
  await page.keyboard.press('v');
  await expect(page.getByRole('heading', { name: 'Files, 1 of 2 viewed' })).toBeVisible();

  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press('Escape');

  // Panels keep their size and whether they are open.
  const edge = page.getByRole('separator', { name: 'Width of Comments' });
  await edge.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(edge).toHaveAttribute('aria-valuenow', '344');
  await page.getByRole('button', { name: 'Hide files' }).click();
  await page.reload();
  await expect(edge).toHaveAttribute('aria-valuenow', '344');
  await expect(page.getByRole('list', { name: 'Files' })).toBeHidden();
});

test('a change with 300 files draws only what is on the screen', async ({
  app: { page },
  github,
  connected,
}) => {
  await addRefunds(github);
  const added = Array.from({ length: 67 }, (_, index) => `+const value${index} = ${index};`);
  const patch = ['@@ -0,0 +1,67 @@', ...added].join('\n');
  const many = Array.from({ length: 300 }, (_, index) =>
    worldFile(`src/part-${String(index).padStart(3, '0')}.ts`, patch, { status: 'added' }),
  );
  await github({ do: 'change', number: 1284, values: { files: many, notes: [] } });
  expect(connected.github).not.toBe('');
  await openReview(page);
  await openFile(page, 'part-299.ts');
  await expect(page.getByText('const value0 = 0;')).toBeVisible();
  expect(await page.locator('[data-kind]').count()).toBeLessThan(150);
});

test('test files are hidden until they are asked for', async ({
  app: { page },
  github,
  connected,
}) => {
  await addRefunds(github);
  const patch = '@@ -1,1 +1,1 @@\n-old line\n+checked line';
  const tests = ['src/refunds/__tests__/retry.test.ts', 'api/test_refunds.py'];
  await github({
    do: 'change',
    number: 1284,
    values: { files: [...files, ...tests.map((path) => worldFile(path, patch))] },
  });
  expect(connected.github).not.toBe('');
  await openReview(page);
  const list = page.getByRole('list', { name: 'Files' });
  await expect(list.getByRole('button')).toHaveCount(2);
  await expect(page.getByText('2 hidden')).toBeVisible();
  await expectAccessible(page);

  await page.getByLabel('Hide test files').click();
  await expect(list.getByRole('button')).toHaveCount(4);
  await openFile(page, 'test_refunds.py');
  await expect(page.getByText('checked line').last()).toBeVisible();
});

test('a long description starts closed and opens when asked', async ({
  app: { page },
  github,
  connected,
}) => {
  await addRefunds(github);
  const description = Array.from({ length: 30 }, (_, index) => `Step ${index} of it.`).join('\n\n');
  await github({ do: 'change', number: 1284, values: { description } });
  expect(connected.github).not.toBe('');
  await openReviews(page);
  await page.getByRole('link', { name: 'Retry failed refunds' }).click();
  await expect(page.getByText('Description')).toBeVisible();
  await expect(page.getByText('Step 7 of it.')).toBeHidden();
  await page.getByText('Description').click();
  await expect(page.getByText('Step 7 of it.')).toBeVisible();
  await expectAccessible(page);
  await page.getByText('Description').click();
  await expect(page.getByText('Step 7 of it.')).toBeHidden();
});
