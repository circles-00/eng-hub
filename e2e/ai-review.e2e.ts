import { expect, type Page } from '@playwright/test';
import { worldFile } from '../packages/testing/src/fakes/forge-world';
import { fakeFingerprint } from '../packages/testing/src/fakes/machines';
import { expectAccessible, openSection } from './app';
import { daysAgo, type Forge, test } from './forges';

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

async function setupProjectAndMachine({
  github,
  call,
  connected,
  jiraKeys = ['WEB'],
}: {
  github: Forge;
  call: (method: string, path: string, body?: unknown) => Promise<Record<string, string>>;
  connected: { workspaceId: string; github: string };
  jiraKeys?: string[];
}) {
  const inside = `/api/w/${connected.workspaceId}`;
  await github({
    do: 'repo_on_machine',
    machine: 'laptop',
    path: '/home/sam/storefront',
    remote: null,
  });
  const project = await call('POST', `${inside}/projects`, {
    connectionId: connected.github,
    repository: 'northwind/storefront',
  });
  if (jiraKeys.length > 0) {
    await call('PATCH', `${inside}/projects/${project.id}`, { jiraKeys });
  }
  const machine = await call('POST', `${inside}/machines`, {
    device: 'laptop',
    login: { user: 'sam', fingerprint: fakeFingerprint('laptop') },
  });
  await call('PUT', `${inside}/projects/${project.id}/checkouts/${machine.id}`, {
    folder: '~/storefront',
  });
  return { projectId: project.id, machineId: machine.id };
}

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

  await openSection(page, 'Reviews');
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

test('AI review shows live progress, survives reload, cancels, displays ticket coverage, suppresses dismissed findings, and streams follow-ups', async ({
  app: { page },
  github,
  connected,
  call,
  hasTouch,
}) => {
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

  await openSection(page, 'Reviews');
  await page.getByRole('link', { name: 'WEB-42 Retry failed refunds' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'WEB-42 Retry failed refunds' }),
  ).toBeVisible();

  // Start a held AI review: shows live progress, survives reload, and cancels cleanly.
  await github({ do: 'ai_plan', review: { hold: true, steps: ['Reading src/refunds/retry.ts'] } });
  const aiSection = page.getByRole('region', { name: 'AI review' });
  await aiSection.getByRole('button', { name: 'Start AI review' }).click();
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

  // Run again to completion with full structured findings and ticket coverage.
  await github({
    do: 'ai_plan',
    review: {
      steps: ['Reading src/refunds/retry.ts', 'Checking WEB-42'],
      output: {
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

  await aiSection.getByRole('button', { name: 'Run AI review again' }).click();
  await expect(
    aiSection.getByText('Retry loop needs an idempotency key before shipping.'),
  ).toBeVisible();
  const coverage = page.getByRole('region', { name: 'Ticket coverage for WEB-42' });
  await expect(coverage).toContainText('Met');
  await expect(coverage).toContainText('Partly met');
  await expect(coverage).toContainText('Missing');
  await expect(coverage).toContainText('Not verifiable');
  await expectAccessible(page);

  // Compact finding expands in place on click.
  if (isNarrow(page)) await openFile(page, 'retry.ts');
  const diffRegion = page.getByRole('region', { name: /^Changes/ });
  const firstFinding = diffRegion.getByRole('button', {
    name: /A refund can be paid twice when a request times out\./,
  });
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
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'review' })).toBeVisible();
  await expect(page.getByRole('textbox').first()).toHaveValue(
    /Check every finding against the actual code/,
  );
  await page.getByRole('link', { name: 'Back to rules and skills' }).click();
  await expect(page.getByRole('link', { name: 'review', exact: true })).toBeVisible();
  await expect(page.getByText('Default review rules')).toBeHidden();
});

test('batch AI review can be started from the Reviews list', async ({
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

  await openSection(page, 'Reviews');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select all in northwind/storefront' }).check();
  await page.getByRole('checkbox', { name: 'Select all in northwind/other-repo' }).check();

  const actionBar = page.getByRole('region', { name: 'Selected changes' });
  await expect(actionBar).toContainText('3 selected');
  await actionBar.getByRole('button', { name: 'Start AI review' }).click();

  const dialog = page.getByRole('dialog', { name: 'Start AI review for 3 changes' });
  await expect(dialog.getByText('1 selected change has no checkout on this machine')).toBeVisible();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Start AI review (2)' }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByText('Started AI review for 2 changes, skipped 1')).toBeVisible();
  await expect(page.getByText('AI: 1 finding')).toHaveCount(2);
});
