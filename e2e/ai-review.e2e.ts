import { expect, type Page } from '@playwright/test';
import { worldFile } from '../packages/testing/src/fakes/forge-world';
import { fakeFingerprint } from '../packages/testing/src/fakes/machines';
import { expectAccessible, openSection, openSettingsPage } from './app';
import { daysAgo, openReviews, setupProjectAndMachine, test } from './forges';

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

const files = [worldFile(retryPath, retryPatch)];
const onRetry = (start: number, end = start) =>
  ({ kind: 'lines', path: retryPath, side: 'new', start, end }) as const;

const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;
const openFile = (page: Page, name: string) =>
  page.getByRole('list', { name: 'Files' }).getByRole('button', { name }).click();
const line = (page: Page, number: number) =>
  page.getByRole('button', { name: `Comment on line ${number}`, exact: true });

test('Jira project keys can be edited and validated on the Projects page', async ({
  app: { page },
  github,
  connected,
}) => {
  await github({
    do: 'add',
    change: { number: 101, repository: 'northwind/storefront', title: 'Initial change' },
    request: { at: daysAgo(1) },
  });
  expect(connected.github).not.toBe('');

  await openReviews(page);
  await page.getByRole('button', { name: 'Add as project: northwind/storefront' }).click();
  await expect(
    page.getByRole('button', { name: 'Add as project: northwind/storefront' }),
  ).toBeHidden();

  await openSection(page, 'Projects');
  await page.getByRole('button', { name: 'Edit northwind/storefront' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit northwind/storefront' });
  await dialog.getByLabel('Jira project keys').fill('123bad');
  await dialog.getByRole('button', { name: 'Save project' }).click();
  await expect(dialog.getByText('A Jira project key looks like WEB')).toBeVisible();

  await dialog.getByLabel('Jira project keys').fill('web, API');
  await dialog.getByRole('button', { name: 'Save project' }).click();
  await expect(dialog).toBeHidden();

  const row = page.getByRole('list', { name: 'Projects' });
  await expect(row).toContainText('Jira:');
  await expect(row).toContainText('WEB');
  await expect(row).toContainText('API');
  await expectAccessible(page);

  await page.reload();
  await expect(page.getByRole('list', { name: 'Projects' })).toContainText('WEB');
  await expect(page.getByRole('list', { name: 'Projects' })).toContainText('API');
});

type Fixtures = Parameters<typeof setupProjectAndMachine>[0] & { app: { page: Page } };

const inDiff = (page: Page) => page.getByRole('region', { name: /^Changes/ });
const refundFinding = (page: Page) =>
  inDiff(page).getByRole('button', {
    name: /A refund can be paid twice when a request times out\./,
  });

/** Opens a change with a ticket, on a machine that can review it. */
async function openRefunds({ app: { page }, github, call, connected }: Fixtures) {
  await github({
    do: 'add',
    change: {
      number: 1284,
      repository: 'northwind/storefront',
      title: 'WEB-42 Retry failed refunds',
      sourceBranch: 'fix/WEB-42-refunds',
      description: 'Retries timed-out refund requests.',
      files,
    },
    request: { at: daysAgo(2) },
  });
  await github({
    do: 'ticket',
    ticket: {
      key: 'WEB-42',
      title: 'Prevent duplicate charges on refund retries',
      description: 'Send an idempotency key and cap retry attempts.',
      comments: [],
    },
  });
  await setupProjectAndMachine({ github, call, connected });

  await openReviews(page);
  await page.getByRole('link', { name: 'WEB-42 Retry failed refunds' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'WEB-42 Retry failed refunds' }),
  ).toBeVisible();
  return page.getByRole('region', { name: 'AI review' });
}

/** The same with a review that found two things. */
async function openReviewed(fixtures: Fixtures) {
  const {
    app: { page },
    github,
  } = fixtures;
  const aiSection = await openRefunds(fixtures);
  await github({
    do: 'ai_plan',
    review: {
      steps: ['Reading src/refunds/retry.ts', 'Checking WEB-42'],
      output: {
        model: 'claude-sonnet-4-6',
        summary: 'Retry loop needs an idempotency key before shipping.',
        verdict: 'request_changes',
        ticketCoverage: {
          ticketKey: 'WEB-42',
          ticketTitle: 'Prevent duplicate charges on refund retries',
          requirements: [
            { requirement: 'Cap retries at 5 attempts', status: 'met', note: 'Loop ends at 5.' },
            {
              requirement: 'Log retry attempts',
              status: 'partly_met',
              note: 'Only final failure is logged.',
            },
            {
              requirement: 'Pass an idempotency key',
              status: 'missing',
              note: 'sendRefund has no idempotency key.',
            },
            {
              requirement: 'Confirm provider supports retries',
              status: 'not_verifiable',
              note: 'Depends on external provider config.',
            },
          ],
        },
        findings: [
          {
            severity: 'critical',
            place: onRetry(12, 14),
            text: 'A refund can be paid twice when a request times out.',
            explanation: 'A timed-out call may still succeed at the payment provider.',
            evidence:
              'src/refunds/retry.ts lines 12-14 retry sendRefund without an idempotency key.',
            suggestion: 'Pass `order.id` as the idempotency key.',
            possibleDuplicateOf: 'marta on line 14',
          },
          {
            severity: 'nit',
            place: onRetry(10),
            text: 'Guard `order.refunded` against negative amounts too.',
            explanation: 'Defensive check.',
            evidence: 'Line 10 checks amount <= 0.',
            suggestion: null,
            possibleDuplicateOf: null,
          },
        ],
      },
    },
    followUp: {
      chunks: ['Yes, passing ', '`order.id` as an idempotency key ', 'prevents duplicate charges.'],
    },
  });

  await aiSection.getByRole('button', { name: 'Start AI review' }).click();
  const startDialog = page.getByRole('dialog', { name: 'Start AI review' });
  await startDialog.getByRole('button', { name: 'Start AI review' }).click();
  await expect(startDialog).toBeHidden();
  await expect(
    aiSection.getByText('Retry loop needs an idempotency key before shipping.'),
  ).toBeVisible();
  return aiSection;
}

test('AI review shows live progress, survives reload and is stopped after asking', async ({
  app,
  github,
  connected,
  call,
}) => {
  const { page } = app;
  const aiSection = await openRefunds({ app, github, connected, call });
  // Start a held AI review via the pre-filled start dialog: one more press starts it.
  await github({ do: 'ai_plan', review: { hold: true, steps: ['Reading src/refunds/retry.ts'] } });
  await aiSection.getByRole('button', { name: 'Start AI review' }).click();
  const startDialog = page.getByRole('dialog', { name: 'Start AI review' });
  await expect(startDialog.getByLabel('Coding tool')).toHaveValue('claude');
  await expectAccessible(page);
  await startDialog.getByRole('button', { name: 'Start AI review' }).click();
  await expect(startDialog).toBeHidden();

  await expect(aiSection.getByText('Reading src/refunds/retry.ts').first()).toBeVisible();
  await expect(aiSection.getByRole('button', { name: 'Stop review' })).toBeVisible();

  // Reloading keeps the running progress visible.
  await page.reload();
  await expect(aiSection.getByRole('button', { name: 'Stop review' })).toBeVisible();
  await aiSection.getByRole('button', { name: 'Stop review' }).click();
  const stopReview = page.getByRole('dialog', { name: 'Stop this AI review?' });
  await expect(stopReview).toContainText('northwind/storefront #1284 on laptop');
  await expect(stopReview.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(aiSection.getByText('Running')).toBeVisible();
  await aiSection.getByRole('button', { name: 'Stop review' }).click();
  await stopReview.getByRole('button', { name: 'Stop review' }).click();
  await expect(stopReview).toBeHidden();
  await expect(aiSection.getByText('Stopped')).toBeVisible();
  await github({ do: 'ai_release' });
});

test('a finished AI review shows the ticket coverage, and answers follow-ups', async ({
  app,
  github,
  connected,
  call,
  hasTouch,
}) => {
  const { page } = app;
  const aiSection = await openReviewed({ app, github, connected, call });
  await expect(aiSection).toContainText('Claude Code');
  await expect(aiSection).toContainText('claude-sonnet-4-6');
  const coverage = page.getByRole('region', { name: 'Ticket coverage for WEB-42' });
  await expect(coverage).toContainText('Met');
  await expect(coverage).toContainText('Partly met');
  await expect(coverage).toContainText('Missing');
  await expect(coverage).toContainText('Not verifiable');
  await expectAccessible(page);

  // Compact finding expands in place on click.
  if (isNarrow(page)) await openFile(page, 'retry.ts');
  const diffRegion = inDiff(page);
  const firstFinding = refundFinding(page);
  await expect(firstFinding).toHaveAttribute('aria-expanded', 'false');
  await firstFinding.click();
  await expect(firstFinding).toHaveAttribute('aria-expanded', 'true');
  await expect(
    diffRegion.getByText('A timed-out call may still succeed at the payment provider.'),
  ).toBeVisible();
  await expect(diffRegion.getByText('marta on line 14')).toBeVisible();

  // Ask a follow-up on this finding and verify streaming + persistence across reload.
  await diffRegion.getByRole('button', { name: 'Ask follow-up' }).click();
  await page.getByLabel('Follow-up question').fill('Should we key on order.id?');
  // What is typed survives a reload.
  await page.reload();
  await firstFinding.click();
  await diffRegion.getByRole('button', { name: 'Ask follow-up' }).click();
  await expect(page.getByLabel('Follow-up question')).toHaveValue('Should we key on order.id?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(
    page.getByText('Yes, passing order.id as an idempotency key prevents duplicate charges.'),
  ).toBeVisible();
  await expectAccessible(page);

  if (isNarrow(page)) {
    await page
      .getByRole('dialog', { name: 'Follow-up' })
      .getByRole('button', { name: 'Done' })
      .click();
  }

  // Ask a follow-up on selected lines too.
  await github({
    do: 'ai_plan',
    followUp: { chunks: ['Line 10 skips orders with no remaining refundable balance.'] },
  });
  if (hasTouch) await page.getByText('if (amount <= 0) return;').tap();
  else await line(page, 10).click();
  await diffRegion.getByRole('button', { name: 'Ask follow-up' }).last().click();
  await page.getByLabel('Follow-up question').fill('When can amount be zero?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(
    page.getByText('Line 10 skips orders with no remaining refundable balance.'),
  ).toBeVisible();

  // A conversation that is gone says so, and there is nothing more to ask it.
  await github({ do: 'ai_expire_sessions' });
  await page.getByLabel('Follow-up question').fill('Anything else?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByText(/no longer available/i)).toBeVisible();
  await expect(page.getByLabel('Follow-up question')).toBeDisabled();
  if (isNarrow(page)) {
    await page
      .getByRole('dialog', { name: 'Follow-up' })
      .getByRole('button', { name: 'Done' })
      .click();
  }
});

test('a dismissed finding stays away after another review, and a conversation goes on', async ({
  app,
  github,
  connected,
  call,
}) => {
  const { page } = app;
  const aiSection = await openReviewed({ app, github, connected, call });
  if (isNarrow(page)) await openFile(page, 'retry.ts');
  const diffRegion = inDiff(page);
  const firstFinding = refundFinding(page);
  await firstFinding.click();
  await diffRegion.getByRole('button', { name: 'Ask follow-up' }).click();
  await page.getByLabel('Follow-up question').fill('Should we key on order.id?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByText('prevents duplicate charges.')).toBeVisible();
  if (isNarrow(page)) {
    await page
      .getByRole('dialog', { name: 'Follow-up' })
      .getByRole('button', { name: 'Done' })
      .click();
  }

  // Dismiss the nit finding in one action without a dialog, then re-run -> stays suppressed!
  const nitFinding = diffRegion.getByRole('button', {
    name: /Guard order\.refunded against negative amounts too\./,
  });
  await nitFinding.click();
  await diffRegion.getByRole('button', { name: 'Dismiss', exact: true }).last().click();
  await expect(page.getByRole('region', { name: 'Review', exact: true })).toContainText(
    '0 accepted, 1 dismissed, 1 undecided',
  );

  // Navigate back to overview on mobile to re-run the AI review.
  if (isNarrow(page)) {
    await page.getByRole('link', { name: 'Back to the overview' }).click();
  }
  await aiSection.getByRole('button', { name: 'Run AI review again' }).click();
  await page
    .getByRole('dialog', { name: 'Run AI review again' })
    .getByRole('button', { name: 'Start AI review' })
    .click();
  await expect(aiSection.getByText('1 left out, as you dismissed it before')).toBeVisible();
  await expect(aiSection.getByText('0 new findings')).toBeVisible();
  await expect(aiSection.getByText('1 found again, and already listed')).toBeVisible();

  // The conversation about a finding goes on after a new review. Stopping an answer asks first.
  if (isNarrow(page)) await openFile(page, 'retry.ts');
  if ((await firstFinding.getAttribute('aria-expanded')) === 'false') await firstFinding.click();
  await diffRegion.getByRole('button', { name: 'Follow-up (2)' }).click();
  await expect(page.getByText('Should we key on order.id?')).toBeVisible();
  await github({ do: 'ai_plan', followUp: { chunks: ['Reading the provider'], hold: true } });
  await page.getByLabel('Follow-up question').fill('Does the provider keep keys?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByText('Reading the provider')).toBeVisible();
  await page.getByRole('button', { name: 'Stop answer' }).click();
  const stopAnswer = page.getByRole('dialog', { name: 'Stop this answer?' });
  await expectAccessible(page);
  await stopAnswer.getByRole('button', { name: 'Stop answer' }).click();
  await expect(stopAnswer).toBeHidden();
  await expect(page.getByText('Reading the provider')).toBeHidden();
  await expect(page.getByText('Does the provider keep keys?')).toBeVisible();
});

test('the default review rules become a rule of the workspace once they are changed', async ({
  app: { page },
}) => {
  await openSection(page, 'Rules and skills');
  await expect(page.getByText('Default review rules')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Change: Default review rules' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'review' })).toBeVisible();
  await expect(page.getByRole('textbox').first()).toHaveValue(
    /Check every finding against the actual code/,
  );
  await page.getByRole('link', { name: 'Back to rules and skills' }).click();
  await expect(page.getByRole('link', { name: 'review', exact: true })).toBeVisible();
  await expect(page.getByText('Default review rules')).toBeHidden();
});

test('the default conflict rules are read, changed, and then the ones an agent follows', async ({
  app: { page },
}) => {
  await openSection(page, 'Rules and skills');
  await page.getByRole('link', { name: 'Default conflict rules' }).click();
  const dialog = page.getByRole('dialog', { name: 'Default conflict rules' });
  await expect(dialog).toContainText('Commit the merge locally');
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByRole('link', { name: 'Default conflict rules' }).click();
  await dialog.getByRole('button', { name: 'Change: Default conflict rules' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'conflicts' })).toBeVisible();
  await expect(page.getByRole('textbox').first()).toHaveValue(/Commit the merge locally/);
  await page.getByRole('link', { name: 'Back to rules and skills' }).click();
  await expect(page.getByRole('link', { name: 'conflicts', exact: true })).toBeVisible();
  await expect(page.getByText('Default conflict rules')).toBeHidden();
  await expect(page.getByText('Default review rules')).toBeVisible();
});

test('batch AI review pre-fills from workspace settings and starts with chosen tool and model', async ({
  app: { page },
  github,
  connected,
  call,
}) => {
  await github({
    do: 'add',
    change: {
      number: 201,
      repository: 'northwind/storefront',
      title: 'Fix tax rounding',
      files,
    },
    request: { at: daysAgo(2) },
  });
  await github({
    do: 'add',
    change: {
      number: 202,
      repository: 'northwind/storefront',
      title: 'Add receipt footer',
      files,
    },
    request: { at: daysAgo(1) },
  });
  await github({
    do: 'add',
    change: {
      number: 301,
      repository: 'northwind/other-repo',
      title: 'Unchecked repo change',
      files,
    },
    request: { at: daysAgo(3) },
  });
  await setupProjectAndMachine({ github, call, connected });
  await call('PUT', `/api/w/${connected.workspaceId}/review-settings`, {
    tool: 'codex',
    choices: { codex: { model: 'gpt-5.3-codex', effort: 'high' } },
  });
  await github({
    do: 'ai_plan',
    review: {
      output: {
        summary: 'Looks good overall.',
        verdict: 'approve',
        findings: [
          {
            severity: 'nit',
            place: onRetry(12),
            text: 'Consider a named constant for retry count.',
            explanation: null,
            evidence: null,
            suggestion: null,
            possibleDuplicateOf: null,
          },
        ],
      },
    },
  });

  await openReviews(page);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select all in northwind/storefront' }).check();
  await page.getByRole('checkbox', { name: 'Select all in northwind/other-repo' }).check();

  const actionBar = page.getByRole('region', { name: 'Selected changes' });
  await expect(actionBar).toContainText('3 selected');
  await actionBar.getByRole('button', { name: 'Start AI review' }).click();

  const dialog = page.getByRole('dialog', { name: 'Start AI review for 3 changes' });
  await expect(dialog.getByText('1 selected change has no checkout on this machine')).toBeVisible();
  await expect(dialog.getByLabel('Coding tool')).toHaveValue('codex');
  await expect(dialog.getByLabel('Model')).toHaveValue('gpt-5.3-codex');
  await expect(dialog.getByLabel('Effort')).toHaveValue('high');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Start AI review (2)' }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByText('Started AI review for 2 changes, skipped 1')).toBeVisible();
  await expect(page.getByText('AI: 1 finding')).toHaveCount(2);

  const requests = (await github({ do: 'review_requests' })) as {
    tool: string;
    model: string | null;
    effort: string | null;
  }[];
  expect(requests).toHaveLength(2);
  expect(requests[0]).toMatchObject({ tool: 'codex', model: 'gpt-5.3-codex', effort: 'high' });
});

test('machine page scans coding tools, shows versions, honest sign-in states, and exact problems', async ({
  app: { page },
  github,
  connected,
  call,
}) => {
  await call('POST', `/api/w/${connected.workspaceId}/machines`, {
    device: 'laptop',
    login: { user: 'sam', fingerprint: fakeFingerprint('laptop') },
  });

  await openSection(page, 'Machines');
  await page.getByRole('link', { name: 'laptop' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'laptop' })).toBeVisible();

  // Never checked yet -> shows empty state and error recovery.
  const toolsPanel = page.locator('section').filter({
    has: page.getByRole('heading', { level: 2, name: 'Coding tools' }),
  });
  await expect(toolsPanel.getByText('Not checked yet')).toBeVisible();

  await github({ do: 'review_tools', machine: 'laptop', fail: true });
  await toolsPanel.getByRole('button', { name: 'Check tools' }).click();
  await expect(toolsPanel.getByRole('alert')).toBeVisible();

  await github({ do: 'review_tools', machine: 'laptop', fail: false });
  await toolsPanel.getByRole('button', { name: 'Check tools' }).click();
  const list = toolsPanel.getByRole('list', { name: 'Coding tools for AI reviews' });
  await expect(list.getByRole('listitem').filter({ hasText: 'Claude Code' })).toContainText(
    'Version 2.1.0 · Signed in',
  );
  await expect(list.getByRole('listitem').filter({ hasText: 'Antigravity' })).toContainText(
    'Version 1.6.4 · Sign-in unknown',
  );
  const gemini = list.getByRole('listitem').filter({ hasText: 'Gemini CLI' });
  await expect(gemini).toContainText("Can't review");
  await expect(gemini).toContainText('cannot yet be held to a review’s read-only limits');
  await expect(list.getByRole('listitem').filter({ hasText: 'Cursor' })).toContainText(
    'Not installed',
  );
  await expectAccessible(page);
});

test('Settings AI reviews configures per-tool models, efforts, custom model validation, and persists across reload', async ({
  app: { page },
  github,
  connected,
  call,
}) => {
  // Works even with no machines connected yet, under the dedicated AI reviews settings sub-page.
  await openSection(page, 'Settings');
  await openSettingsPage(page, 'AI reviews', 'AI review settings');
  const aiPanel = page.locator('section').filter({
    has: page.getByRole('heading', { level: 2, name: 'AI reviews' }),
  });
  await expect(aiPanel.getByText('No machine is connected yet')).toBeVisible();

  // Connect and scan a machine so models load from the machine's tools.
  const inside = `/api/w/${connected.workspaceId}`;
  const machine = await call('POST', `${inside}/machines`, {
    device: 'laptop',
    login: { user: 'sam', fingerprint: fakeFingerprint('laptop') },
  });
  await call('POST', `${inside}/machines/${machine.id}/review-tools`);
  await page.reload();
  await expect(aiPanel.getByLabel('Model')).toBeVisible();

  // Choose Codex as the default tool, which activates the Codex tab, then pick a listed model and effort.
  await aiPanel.getByLabel('Default coding tool').selectOption('codex');
  await expect(aiPanel.getByRole('tab', { name: /Codex/ })).toHaveAttribute('data-state', 'active');
  await aiPanel.getByRole('combobox', { name: 'Model' }).selectOption('gpt-5.3-codex');
  await aiPanel.getByLabel('Effort').selectOption('high');

  // Switch to the Claude Code tab with a custom model name and test validation.
  await aiPanel.getByRole('tab', { name: /Claude Code/ }).click();
  await aiPanel.getByRole('combobox', { name: 'Model' }).selectOption('__custom__');
  await aiPanel.getByLabel('Custom model name').fill('--bad-model');
  await expect(aiPanel.getByText('This is not the name of a model.')).toBeVisible();
  await aiPanel.getByLabel('Custom model name').fill('claude-sonnet-4-6');
  await aiPanel.getByLabel('Effort').selectOption('max');

  // Switch to the Antigravity tab: models have no efforts -> Effort selector is hidden.
  await aiPanel.getByRole('tab', { name: /Antigravity/ }).click();
  await aiPanel.getByRole('combobox', { name: 'Model' }).selectOption('gemini-3-pro');
  await expect(aiPanel.getByLabel('Effort')).toBeHidden();

  await aiPanel.getByRole('button', { name: 'Save AI review settings' }).click();
  await expect(aiPanel.getByText('AI review settings saved')).toBeVisible();
  await expectAccessible(page);

  // Reload and confirm everything persisted across tabs.
  await page.reload();
  await expect(aiPanel.getByLabel('Default coding tool')).toHaveValue('codex');
  await expect(aiPanel.getByLabel('Model')).toHaveValue('gpt-5.3-codex');
  await expect(aiPanel.getByLabel('Effort')).toHaveValue('high');
  await aiPanel.getByRole('tab', { name: /Claude Code/ }).click();
  await expect(aiPanel.getByLabel('Custom model name')).toHaveValue('claude-sonnet-4-6');
  await expect(aiPanel.getByLabel('Effort')).toHaveValue('max');
  await aiPanel.getByRole('tab', { name: /Antigravity/ }).click();
  await expect(aiPanel.getByLabel('Model')).toHaveValue('gemini-3-pro');

  // Offline machine shows a clear notice and still lets the user type a model.
  await github({ do: 'machine_online', machine: 'laptop', online: false });
  await page.reload();
  await expect(aiPanel.getByText('laptop is offline')).toBeVisible();
  await github({ do: 'machine_online', machine: 'laptop', online: true });
});

test('an AI review is not started on a machine that is offline', async ({
  app: { page },
  github,
  connected,
  call,
}) => {
  await github({
    do: 'add',
    change: { number: 506, repository: 'northwind/storefront', title: 'Round amounts', files },
    request: { at: daysAgo(1) },
  });
  await setupProjectAndMachine({ github, call, connected });
  await openReviews(page);
  await page.getByRole('link', { name: 'Round amounts' }).click();
  const open = page.getByRole('button', { name: 'Start AI review' });
  const dialog = page.getByRole('dialog', { name: 'Start AI review' });
  const start = dialog.getByRole('button', { name: 'Start AI review' });
  await open.click();
  await expect(start).toBeEnabled();
  await github({ do: 'machine_online', machine: 'laptop', online: false });
  await page.reload();
  await open.click();
  await expect(dialog.getByText('laptop is offline')).toBeVisible();
  await expect(start).toBeDisabled();
  await expectAccessible(page);
});

test('Start AI review refuses when machine is unchecked or lacks default tool, switches tool defaults without changing settings, and shows tool/model and notGiven warning on review', async ({
  app: { page },
  github,
  connected,
  call,
}) => {
  await github({
    do: 'add',
    change: {
      number: 505,
      repository: 'northwind/storefront',
      title: 'Switch payment retry backoff',
      files,
    },
    request: { at: daysAgo(1) },
  });

  // Set up two machines: laptop (has Claude & Codex) and build-box (only Claude, lacks Codex).
  const { projectId } = await setupProjectAndMachine({
    github,
    call,
    connected,
    deviceName: 'laptop',
    checkTools: false,
  });
  await github({
    do: 'repo_on_machine',
    machine: 'build-box',
    path: '/home/sam/storefront',
    remote: null,
  });
  await github({
    do: 'review_tools',
    machine: 'build-box',
    found: [
      {
        tool: 'claude',
        path: '/usr/local/bin/claude',
        version: '2.1.0',
        signedIn: true,
        canReview: true,
        problem: null,
      },
      {
        tool: 'codex',
        path: null,
        version: null,
        signedIn: null,
        canReview: false,
        problem: null,
      },
    ],
  });
  const inside = `/api/w/${connected.workspaceId}`;
  const buildBox = await call('POST', `${inside}/machines`, {
    device: 'build-box',
    login: { user: 'sam', fingerprint: fakeFingerprint('build-box') },
  });
  await call('PUT', `${inside}/projects/${projectId}/checkouts/${buildBox.id}`, {
    folder: '~/storefront',
  });
  await call('POST', `${inside}/machines/${buildBox.id}/review-tools`);

  // Workspace defaults: Codex with gpt-5.3-codex / high, Claude with opus / max.
  await call('PUT', `${inside}/review-settings`, {
    tool: 'codex',
    choices: {
      codex: { model: 'gpt-5.3-codex', effort: 'high' },
      claude: { model: 'opus', effort: 'max' },
    },
  });

  await openReviews(page);
  await page.getByRole('link', { name: 'Switch payment retry backoff' }).click();
  const aiSection = page.getByRole('region', { name: 'AI review' });
  await aiSection.getByRole('button', { name: 'Start AI review' }).click();

  const dialog = page.getByRole('dialog', { name: 'Start AI review' });
  // laptop has not been checked yet -> refuses to start and offers Check tools right in place.
  await expect(dialog.getByText('laptop has not been checked for coding tools yet')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Start AI review' })).toBeDisabled();

  // Switch to build-box (checked, lacks Codex) -> refuses and NEVER silently switches to Claude!
  await dialog.getByLabel('Machine').selectOption({ label: 'build-box' });
  await expect(dialog.getByText('Codex is not installed on build-box.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Start AI review' })).toBeDisabled();
  await expectAccessible(page);

  // Switch back to laptop and check tools inside the dialog.
  await dialog.getByLabel('Machine').selectOption({ label: 'laptop' });
  await dialog.getByRole('button', { name: 'Check tools' }).click();
  await expect(dialog.getByLabel('Coding tool')).toHaveValue('codex');
  await expect(dialog.getByLabel('Model')).toHaveValue('gpt-5.3-codex');
  await expect(dialog.getByLabel('Effort')).toHaveValue('high');
  await expect(dialog.getByRole('button', { name: 'Start AI review' })).toBeEnabled();

  // Switch tool to Claude Code for this run only -> fills Claude's own defaults (opus / max).
  await dialog.getByLabel('Coding tool').selectOption('claude');
  await expect(dialog.getByLabel('Model')).toHaveValue('opus');
  await expect(dialog.getByLabel('Effort')).toHaveValue('max');

  await github({
    do: 'ai_plan',
    review: {
      output: {
        summary: 'Checked retry timing.',
        verdict: 'comment',
        notGiven: ['skills/review/diagram.png', 'skills/review/spec.pdf'],
      },
    },
  });
  await dialog.getByRole('button', { name: 'Start AI review' }).click();
  await expect(dialog).toBeHidden();

  // Review shows tool, model, effort, and the notGiven warning listing exact files.
  await expect(aiSection).toContainText('Claude Code');
  await expect(aiSection).toContainText('opus');
  await expect(aiSection).toContainText('max effort');
  await expect(
    aiSection.getByText('2 rule or skill files could not be given to Claude Code'),
  ).toBeVisible();
  await expect(aiSection).toContainText('skills/review/diagram.png');
  await expect(aiSection).toContainText('skills/review/spec.pdf');
  await expectAccessible(page);

  // Engine received the overridden tool/model/effort, while workspace settings stayed on Codex!
  const requests = (await github({ do: 'review_requests' })) as {
    tool: string;
    model: string | null;
    effort: string | null;
  }[];
  expect(requests.at(-1)).toMatchObject({ tool: 'claude', model: 'opus', effort: 'max' });

  const settings = await call('GET', `${inside}/review-settings`);
  expect(settings.tool).toBe('codex');
  expect(settings.choices.codex).toEqual({ model: 'gpt-5.3-codex', effort: 'high' });
});
