import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test as appTest, createWorkspace, expectAccessible, openSection } from './app';
import type { DayCommand } from './day-hub';

const acmeSite = 'https://acme.atlassian.net';
const sideSite = 'https://side.atlassian.net';
const jiraEmail = 'sam@acme.com';
const jiraToken = 'jira-e2e-secret-token';

type Act = (command: DayCommand) => Promise<unknown>;

const test = appTest.extend<{ act: Act }>({
  script: fileURLToPath(new URL('./day-hub.ts', import.meta.url)),
  act: async ({ hub }, use) =>
    use(async (command) => {
      const response = await fetch(hub.control() ?? '', {
        method: 'POST',
        body: JSON.stringify(command),
      });
      if (!response.ok) throw new Error(`${command.do} failed`);
      return response.json();
    }),
});

const workspaceOf = (page: Page) => new URL(page.url()).pathname.split('/')[2] ?? '';

async function connectJira(page: Page, label: string, site: string) {
  await openSection(page, 'Connections');
  await page.getByRole('button', { name: 'Add connection' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add connection' });
  await dialog.getByLabel('Service').selectOption('Jira');
  await dialog.getByLabel('Label').fill(label);
  await dialog.getByLabel('Site address').fill(site);
  await dialog.getByLabel('Account email').fill(jiraEmail);
  await dialog.getByLabel('Token').fill(jiraToken);
  await dialog.getByRole('button', { name: 'Save connection' }).click();
  await expect(dialog).toBeHidden();
}

test('connects Jira, shows tickets & safe ticket detail, transitions status with confirm + audit (DY-1, DY-2, WS-3, SY-6, SY-10)', async ({
  app: { page },
  act,
}) => {
  const workspaceId = workspaceOf(page);
  await act({
    do: 'seedProject',
    workspaceId,
    repository: 'acme/web',
    jiraKeys: ['WEB'],
  });
  await act({
    do: 'seedChange',
    workspaceId,
    repository: 'acme/web',
    number: 128,
    title: 'WEB-101: Add keyboard navigation',
    branch: 'feat/web-101-nav',
  });
  await act({
    do: 'addTicket',
    site: 'acme',
    key: 'WEB-101',
    summary: 'Add keyboard navigation',
    status: 'In Progress',
    statusCategory: 'in_progress',
    description: 'Support shortcuts across pages.\n\n<script>window.__xss = true</script>',
    comments: [
      {
        id: 'c1',
        author: 'Ana',
        body: 'Verify focus ring contrast.\n<img src=x onerror="window.__xss=true">',
        createdAt: '2026-01-05T08:00:00.000Z',
        updatedAt: '2026-01-05T08:00:00.000Z',
      },
    ],
  });
  await act({
    do: 'addTicket',
    site: 'acme',
    key: 'WEB-102',
    summary: 'Improve empty state copy',
    status: 'To Do',
    statusCategory: 'todo',
  });

  await connectJira(page, 'Acme Jira', acmeSite);
  await page.getByRole('button', { name: 'Check Acme Jira' }).click();
  await expect(
    page.getByText('Acme Jira works, and is signed in as Sam Rivera (sam@acme.com)'),
  ).toBeVisible();
  expect(await page.content()).not.toContain(jiraToken);

  await openSection(page, 'Tickets');
  await expect(page.getByRole('link', { name: 'Add keyboard navigation' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Improve empty state copy' })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('link', { name: 'Add keyboard navigation' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Add keyboard navigation' }),
  ).toBeVisible();
  await expect(page.getByText('Support shortcuts across pages.')).toBeVisible();
  await expect(page.getByText('<script>window.__xss = true</script>')).toBeVisible();
  await expect(page.getByText('Verify focus ring contrast.')).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { __xss?: boolean }).__xss),
  ).toBeUndefined();
  await expect(page.getByRole('link', { name: 'WEB-101: Add keyboard navigation' })).toBeVisible();
  await expect(page.getByText('No agents on this ticket yet')).toBeVisible();
  await expectAccessible(page);

  // Status transition asks confirmation naming ticket, status, and Jira site (SY-10).
  await page.getByLabel('Status').selectOption({ label: 'In Review' });
  const confirm = page.getByRole('dialog', { name: 'Move WEB-101 to In Review?' });
  await expect(confirm).toContainText('acme.atlassian.net');
  await expectAccessible(page);
  await confirm.getByRole('button', { name: 'Move to In Review' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByLabel('Status')).toContainText('In Review');

  await openSection(page, 'Audit log');
  const log = page.getByRole('list', { name: 'Audit log' });
  await expect(log).toContainText('Changed ticket status in Jira');
  await expect(log).toContainText('WEB-101: In Progress to In Review on acme.atlassian.net');
  expect(await page.content()).not.toContain(jiraToken);
});

test('single global running timer switches across workspaces and notifies (DY-3)', async ({
  app: { page },
  act,
}) => {
  await act({ do: 'addTicket', site: 'acme', key: 'WEB-10', summary: 'Fix auth' });
  await act({ do: 'addTicket', site: 'side', key: 'BOX-5', summary: 'Ship feed' });

  await connectJira(page, 'Acme Jira', acmeSite);
  await openSection(page, 'Tickets');

  // One-tap Start timer (NO confirmation dialog!).
  await page.getByRole('button', { name: 'Start timer for WEB-10' }).click();
  const runningBar = page.getByRole('group', { name: 'Running timer' }).first();
  await expect(runningBar).toContainText('WEB-10');

  // Create second workspace and connect its Jira.
  await openSection(page, 'Workspaces');
  await page.getByRole('button', { name: 'New workspace' }).click();
  await createWorkspace(page, 'Side');
  await connectJira(page, 'Side Jira', sideSite);
  await openSection(page, 'Tickets');

  // Starting timer in Side stops Acme's timer and tells the user clearly.
  await page.getByRole('button', { name: 'Start timer for BOX-5' }).click();
  await expect(page.getByText(/Stopped timer on WEB-10 in Acme/)).toBeVisible();
  await expect(runningBar).toContainText('BOX-5');

  // One-tap stop from the top bar.
  await runningBar.getByRole('button', { name: 'Stop timer on BOX-5' }).click();
  await expect(page.getByRole('group', { name: 'Running timer' })).toHaveCount(0);
});

test('time entries, totals, idempotent worklog send, partial failure retry, and edit-update (DY-4, DY-5, SY-10)', async ({
  app: { page },
  act,
}) => {
  const workspaceId = workspaceOf(page);
  await act({ do: 'seedProject', workspaceId, repository: 'acme/web', jiraKeys: ['WEB'] });
  await act({ do: 'addTicket', site: 'acme', key: 'WEB-1', summary: 'One' });
  await act({ do: 'addTicket', site: 'acme', key: 'WEB-2', summary: 'Two' });
  await connectJira(page, 'Acme Jira', acmeSite);

  await openSection(page, 'Time');
  const today = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

  async function addEntry(ticket: string, startTime: string, endTime: string, note: string) {
    await page.getByRole('button', { name: 'Add entry', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Add time entry' });
    await dialog.getByLabel('Ticket key').fill(ticket);
    await dialog.getByLabel('Start').fill(`${datePart}T${startTime}`);
    await dialog.getByLabel('End').fill(`${datePart}T${endTime}`);
    await dialog.getByLabel('Note (optional)').fill(note);
    await dialog.getByRole('button', { name: 'Add entry' }).click();
    await expect(dialog).toBeHidden();
  }

  await addEntry('WEB-1', '09:00', '10:00', 'Initial work');
  await addEntry('WEB-2', '10:00', '10:30', 'Second task');

  // Verify day & week totals by ticket and by project.
  await expect(page.getByText('acme/web')).toBeVisible();
  await expect(page.getByText('1h 30m').first()).toBeVisible();
  await page.getByRole('tab', { name: /^Week/ }).click();
  await expect(page.getByText('Week totals by project')).toBeVisible();
  await expectAccessible(page);

  // Partial failure on WEB-2: WEB-1 sends, WEB-2 fails, Retry sends only WEB-2 with no duplicates!
  await act({ do: 'failWorklog', site: 'acme', key: 'WEB-2' });
  await page.getByRole('button', { name: 'Select unsent (2)' }).click();
  await page.getByRole('button', { name: 'Send 2 to Jira' }).click();
  const preview = page.getByRole('dialog', { name: 'Send 2 worklogs to Jira?' });
  await expect(preview).toContainText('acme.atlassian.net');
  await expect(preview).toContainText('WEB-1');
  await expect(preview).toContainText('WEB-2');
  await preview.getByRole('button', { name: 'Send 2 worklogs to Jira' }).click();
  await expect(preview).toBeHidden();

  await expect(page.getByText('1 sent to Jira, 1 failed')).toBeVisible();
  await act({ do: 'failWorklog', site: 'acme', key: null });
  await page.getByRole('button', { name: 'Retry failed (1)' }).click();
  const retryDialog = page.getByRole('dialog', { name: 'Send 1 worklog to Jira?' });
  await retryDialog.getByRole('button', { name: 'Send 1 worklog to Jira' }).click();
  await expect(page.getByText('Sent 1 worklog to Jira')).toBeVisible();

  expect(await act({ do: 'worklogs', site: 'acme', key: 'WEB-1' })).toHaveLength(1);
  expect(await act({ do: 'worklogs', site: 'acme', key: 'WEB-2' })).toHaveLength(1);

  // Edit synced WEB-1 -> Modified -> resend updates SAME worklog (still length 1!).
  await page.getByRole('button', { name: 'Edit WEB-1 entry' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit WEB-1 entry' });
  await edit.getByLabel('End').fill(`${datePart}T10:30`);
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Modified (will update worklog)')).toBeVisible();

  await page.getByRole('checkbox', { name: 'Select WEB-1 entry' }).check();
  await page.getByRole('button', { name: 'Send 1 to Jira' }).click();
  const updatePreview = page.getByRole('dialog', { name: 'Send 1 worklog to Jira?' });
  await expect(updatePreview).toContainText('update existing worklog');
  await updatePreview.getByRole('button', { name: 'Send 1 worklog to Jira' }).click();
  await expect(updatePreview).toBeHidden();

  const web1Worklogs = (await act({ do: 'worklogs', site: 'acme', key: 'WEB-1' })) as {
    timeSpentSeconds: number;
  }[];
  expect(web1Worklogs).toHaveLength(1);
  expect(web1Worklogs[0]?.timeSpentSeconds).toBe(5_400);

  // Delete entry asks confirmation (SY-10).
  await page.getByRole('button', { name: 'Delete WEB-2 entry' }).click();
  const delDialog = page.getByRole('dialog', { name: 'Delete time entry for WEB-2?' });
  await delDialog.getByRole('button', { name: 'Delete entry' }).click();
  await expect(delDialog).toBeHidden();
});

test('Quick add, Today order, partial Jira outage (SY-7), and read-only All workspaces view (DY-6, DY-7, DY-8)', async ({
  app: { page },
  act,
  hasTouch,
}) => {
  const workspaceId = workspaceOf(page);
  await act({
    do: 'addTicket',
    site: 'acme',
    key: 'WEB-7',
    summary: 'Build Today screen',
    status: 'In Progress',
    statusCategory: 'in_progress',
  });
  await act({
    do: 'seedChange',
    workspaceId,
    repository: 'acme/web',
    number: 99,
    title: 'Fix header alignment',
    branch: 'fix/header',
  });
  await connectJira(page, 'Acme Jira', acmeSite);
  await openSection(page, 'Today');

  // Open Quick add via ⌘K on desktop or Quick add button on mobile (DY-6).
  if (hasTouch) {
    await page
      .getByRole('button', { name: /Quick add/ })
      .first()
      .tap();
  } else {
    await page.keyboard.press('Control+k');
  }
  const quick = page.getByRole('dialog', { name: 'Quick add' });
  await quick.getByLabel('Type a line').fill('waiting on Ana for API keys, today');
  await expect(quick.getByLabel('Kind')).toHaveValue('waiting_on');
  await expect(quick.getByLabel('Details')).toHaveValue('API keys');
  await expect(quick.getByLabel('Person (optional)')).toHaveValue('Ana');
  await quick.getByRole('button', { name: 'Save item' }).click();
  await expect(quick).toBeHidden();

  // Today shows Needs you -> Tickets in progress -> Changes awaiting review.
  await expect(page.getByRole('list', { name: 'Needs you' })).toContainText('API keys');
  await expect(page.getByRole('list', { name: 'Tickets in progress' })).toContainText(
    'Build Today screen',
  );
  await expect(page.getByRole('list', { name: 'Changes awaiting review' })).toContainText(
    'Fix header alignment',
  );
  await expectAccessible(page);

  // Jira outage degrades ONLY the Jira section with a Retry button (SY-7).
  await act({ do: 'setOutage', site: 'acme', outage: 'down' });
  await page.reload();
  await expect(page.getByText('Jira (acme.atlassian.net) did not respond')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Needs you' })).toContainText('API keys');
  await act({ do: 'setOutage', site: 'acme', outage: null });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('list', { name: 'Tickets in progress' })).toContainText(
    'Build Today screen',
  );

  // Optional All workspaces view: OFF by default, strictly read-only counts & titles (DY-8).
  const toggle = page.getByRole('switch', { name: 'All workspaces' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(
    page.getByText('Read-only overview across all workspaces. Open a workspace to take action.'),
  ).toBeVisible();
  await expect(page.getByText('WEB-7: Build Today screen')).toBeVisible();
  await expect(page.getByRole('button', { name: /Start timer/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Delete/ })).toHaveCount(0);
  await expectAccessible(page);
  await toggle.click();

  // Mark done & delete with confirmation (SY-10).
  await page.getByRole('button', { name: 'Delete API keys' }).click();
  const confirmDel = page.getByRole('dialog', { name: 'Delete this waiting-on item?' });
  await confirmDel.getByRole('button', { name: 'Delete item' }).click();
  await expect(confirmDel).toBeHidden();
});
