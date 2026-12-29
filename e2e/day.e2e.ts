import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { fakeFingerprint } from '../packages/testing/src/fakes/machines';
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
    page.getByText('Signed in as Sam Rivera (sam@acme.com), checked just now'),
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

test('logs time by hand from a ticket, the list and the Time page, and edits and deletes it (DY-3, DY-4, DY-5, SY-10)', async ({
  app: { page },
  act,
  hasTouch,
}) => {
  const workspaceId = workspaceOf(page);
  await act({ do: 'seedProject', workspaceId, repository: 'acme/web', jiraKeys: ['WEB'] });
  await act({ do: 'addTicket', site: 'acme', key: 'WEB-1', summary: 'Fix sign in' });
  await act({
    do: 'addTicket',
    site: 'acme',
    key: 'WEB-2',
    summary: 'Rework navigation',
    sprint: null,
  });
  await connectJira(page, 'Acme Jira', acmeSite);
  const dialog = page.getByRole('dialog', { name: 'Log time' });
  const save = dialog.getByRole('button', { name: 'Log time' });

  // From the list, with one tap for the amount.
  await openSection(page, 'Tickets');
  await page.getByRole('button', { name: 'Log time on WEB-1' }).click();
  await expect(dialog.getByLabel('Time spent')).toBeFocused();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: '1h', exact: true }).click();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^Logged 1h on WEB-1 for /)).toBeVisible();

  // From the ticket itself, with a note.
  await page.getByRole('link', { name: 'Fix sign in' }).click();
  await page.getByRole('button', { name: 'Log time', exact: true }).click();
  await save.click();
  await expect(dialog.getByText('Enter how long it took.')).toBeVisible();
  await dialog.getByLabel('Time spent').fill('45');
  await save.click();
  await expect(dialog.getByText('Hours or minutes? Write 45h or 45m.')).toBeVisible();
  await dialog.getByLabel('Time spent').fill('45m');
  await dialog.getByLabel('Note (optional)').fill('Pairing');
  await save.click();
  await expect(dialog).toBeHidden();
  const tracked = page.getByRole('list', { name: 'Tracked time' });
  await expect(tracked.getByRole('listitem')).toHaveCount(2);
  await expect(tracked).toContainText('Pairing');
  // Nobody said when it began, so no time of day is shown.
  await expect(tracked).not.toContainText(/\d:\d\d/);

  // On the Time page the ticket is chosen: recent ones first, then the sprint, then the others.
  await openSection(page, 'Time');
  const entries = page.getByRole('list', { name: 'Time entries' });
  await expect(entries.getByRole('listitem')).toHaveCount(2);
  await page.getByRole('button', { name: 'Log time', exact: true }).click();
  const search = dialog.getByRole('combobox', { name: 'Ticket' });
  await expect(search).toBeFocused();
  await expect(dialog.getByRole('option')).toHaveText([
    'Fix sign inWEB-1 · Recent',
    'Rework navigationWEB-2',
  ]);
  await expectAccessible(page);
  await search.fill('nav');
  await expect(dialog.getByRole('option')).toHaveCount(1);
  if (hasTouch) await dialog.getByRole('option').tap();
  else await search.press('Enter');
  await expect(dialog.getByLabel('Time spent')).toBeFocused();
  await dialog.getByLabel('Time spent').fill('1:30');
  await dialog.getByLabel('Start (optional)').fill('09:00');
  await save.click();
  await expect(dialog).toBeHidden();
  const timed = entries.getByRole('listitem').filter({ hasText: 'Rework navigation' });
  await expect(timed).toContainText(/09:00.*10:30/);
  await expect(timed).toContainText('1h 30m');
  await expect(page.getByText('3h 15m').first()).toBeVisible();
  await expect(page.getByRole('row', { name: /acme\/web 3h 15m/ })).toBeVisible();

  // Editing uses the same form. Without its start, only the day is left.
  await page.getByRole('button', { name: 'Edit WEB-2 entry' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit time' });
  await expect(edit.getByLabel('Time spent')).toHaveValue('1h 30m');
  await edit.getByLabel('Start (optional)').fill('');
  await edit.getByRole('button', { name: '2h', exact: true }).click();
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit).toBeHidden();
  await expect(timed).toContainText('2h');
  await expect(timed).not.toContainText('09:00');

  await page.getByRole('tab', { name: 'Week' }).click();
  await expect(page.getByText('3h 45m').first()).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Delete WEB-2 entry' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete time entry for WEB-2?' });
  await expect(confirm).toContainText('This removes 2h on WEB-2');
  await confirm.getByRole('button', { name: 'Delete entry' }).click();
  await expect(confirm).toBeHidden();
  await expect(entries.getByRole('listitem')).toHaveCount(2);
  await expect(page.getByText(/worklog|not sent/i)).toHaveCount(0);
});

test('logs time on any key while Jira is down, on the day that is shown (DY-3, SY-7)', async ({
  app: { page },
  act,
}) => {
  await connectJira(page, 'Acme Jira', acmeSite);
  await act({ do: 'setOutage', site: 'acme', outage: 'down' });
  await openSection(page, 'Time');
  await page.getByLabel('Day', { exact: true }).and(page.locator('input')).fill('2026-01-05');
  await page.getByRole('button', { name: 'Log time', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Log time' });
  await expect(dialog.getByText(/Can’t read tickets from acme.atlassian.net/)).toBeVisible();
  await expect(dialog.getByLabel('Day')).toHaveValue('2026-01-05');
  await dialog.getByRole('combobox', { name: 'Ticket' }).fill('ops-12');
  await dialog.getByRole('option', { name: /OPS-12/ }).click();
  await dialog.getByLabel('Time spent').fill('2h');
  await dialog.getByRole('button', { name: 'Log time' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('list', { name: 'Time entries' })).toContainText('OPS-12');
});

test('trying again after a lost answer logs the time once, as the form shows it (DY-3)', async ({
  app: { page },
}) => {
  let isLost = true;
  await page.route('**/time/entries', async (route) => {
    if (isLost) {
      await route.fetch();
      await route.abort();
    } else await route.continue();
  });
  await openSection(page, 'Time');
  const dialog = page.getByRole('dialog', { name: 'Log time' });
  const log = async (key: string) => {
    await page.getByRole('button', { name: 'Log time', exact: true }).click();
    await dialog.getByRole('combobox', { name: 'Ticket' }).fill(key);
    await dialog.getByRole('option', { name: new RegExp(key) }).click();
    await dialog.getByRole('button', { name: '1h', exact: true }).click();
  };
  const save = dialog.getByRole('button', { name: 'Log time' });
  const entries = page.getByRole('list', { name: 'Time entries' }).getByRole('listitem');

  await log('OPS-1');
  await save.click();
  await expect(dialog.getByText("The hub didn't answer.")).toBeVisible();
  isLost = false;
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(entries).toHaveCount(1);

  // What was typed after the lost answer is kept too.
  isLost = true;
  await log('OPS-2');
  await save.click();
  await expect(dialog.getByText("The hub didn't answer.")).toBeVisible();
  await dialog.getByRole('button', { name: '2h', exact: true }).click();
  await dialog.getByLabel('Note (optional)').fill('Longer than thought');
  isLost = false;
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText('Longer than thought');
  await expect(entries.first()).toContainText('2h');

  // Closing the form after a lost answer shows what was saved, and the next one is a new entry.
  isLost = true;
  await log('OPS-3');
  await save.click();
  await expect(dialog.getByText("The hub didn't answer.")).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(entries).toHaveCount(3);
  isLost = false;
  await log('OPS-3');
  await save.click();
  await expect(entries).toHaveCount(4);
});

test('a long note shows in full, and a day of another year shows its year (DY-4)', async ({
  app: { page },
}) => {
  await openSection(page, 'Time');
  const day = page.getByLabel('Day', { exact: true }).and(page.locator('input'));
  await day.fill('2024-02-29');
  await page.getByRole('button', { name: 'Log time', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Log time' });
  await dialog.getByRole('combobox', { name: 'Ticket' }).fill('OPS-12');
  await dialog.getByRole('option', { name: /OPS-12/ }).click();
  await dialog.getByRole('button', { name: '1h', exact: true }).click();
  const note = `${'Looked into the retry queue and the vendor calls. '.repeat(12)}The end`;
  await dialog.getByLabel('Note (optional)').fill(note);
  await dialog.getByRole('button', { name: 'Log time' }).click();
  await expect(dialog).toBeHidden();

  const isInFull = () =>
    page.getByText(note).evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const text = range.getBoundingClientRect();
      for (let box = element.parentElement; box; box = box.parentElement) {
        if (getComputedStyle(box).overflow === 'visible') continue;
        const { right, bottom } = box.getBoundingClientRect();
        if (text.right > right + 1 || text.bottom > bottom + 1) return false;
        if (box.matches('li')) break;
      }
      return text.right <= window.innerWidth;
    });
  expect(await isInFull()).toBe(true);
  await expect(page.getByRole('heading', { name: /2024/ })).toBeVisible();
  await page.getByRole('button', { name: 'Delete OPS-12 entry' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete time entry for OPS-12?' });
  await expect(confirm).toContainText('2024');
  await confirm.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('link', { name: 'OPS-12' }).first().click();
  await expect(page.getByRole('list', { name: 'Tracked time' })).toContainText('2024');
  expect(await isInFull()).toBe(true);
});

test('time that was once sent to Jira stays, as do its lines in the audit log (DY-5)', async ({
  app: { page },
  act,
}) => {
  await act({ do: 'seedSentTime', workspaceId: workspaceOf(page), ticketKey: 'WEB-9' });
  await openSection(page, 'Time');
  await page.getByRole('tab', { name: 'Week' }).click();
  await expect(page.getByRole('list', { name: 'Time entries' })).toContainText('Sent long ago');
  await page.getByRole('button', { name: 'Edit WEB-9 entry' }).click();
  await page.getByLabel('Note (optional)').fill('Still editable');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('list', { name: 'Time entries' })).toContainText('Still editable');
  await openSection(page, 'Audit log');
  await expect(page.getByRole('list', { name: 'Audit log' })).toContainText(
    'Sent a worklog to Jira',
  );
});

const workflow = [
  { name: 'To do', category: 'todo' },
  { name: 'In progress', category: 'in_progress' },
  { name: 'Code review', category: 'in_progress' },
  { name: 'Done', category: 'done' },
] as const;

test('tickets follow the workflow, and the filters last (DY-1)', async ({ app: { page }, act }) => {
  await act({
    do: 'setWorkflow',
    site: 'acme',
    projectKey: 'WEB',
    type: 'scrum',
    statuses: [...workflow],
  });
  const statusOf = [workflow[2], workflow[0], workflow[3], workflow[1], workflow[2], workflow[0]];
  for (const [index, { name, category }] of statusOf.entries()) {
    await act({
      do: 'addTicket',
      site: 'acme',
      key: `WEB-${index + 1}`,
      summary: `${name} number ${index + 1}`,
      status: name,
      statusCategory: category,
      sprint: index < 4 ? 'active' : null,
    });
  }
  await connectJira(page, 'Acme Jira', acmeSite);
  await openSection(page, 'Tickets');
  const groups = page.getByRole('main').getByRole('heading', { level: 2 });
  await expect(groups).toHaveText(['To do (1)', 'In progress (1)', 'Code review (1)', 'Done (1)']);
  const sprint = page.getByRole('switch', { name: 'Current sprint' });
  await expect(sprint).toBeChecked();
  await expect(page.getByText('2 of 6 hidden')).toBeVisible();
  await expectAccessible(page);

  // What to type fits, whatever the size of the screen.
  const search = page.getByLabel('Search tickets');
  const placeholderRoom = await search.evaluate((input: HTMLInputElement) => {
    const { font, paddingLeft, paddingRight } = getComputedStyle(input);
    const pen = document.createElement('canvas').getContext('2d');
    if (!pen) return 0;
    pen.font = font;
    const text = pen.measureText(input.placeholder).width;
    return (
      input.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight) - text
    );
  });
  expect(placeholderRoom).toBeGreaterThan(0);

  // The filters leave the list on the screen, also on a phone.
  const firstRow = await page.getByRole('link', { name: 'To do number 2' }).boundingBox();
  expect(firstRow?.y).toBeLessThan((page.viewportSize()?.height ?? 0) / 2);

  await sprint.click();
  await expect(groups).toHaveText(['To do (2)', 'In progress (1)', 'Code review (2)', 'Done (1)']);
  await page.getByLabel('Status').selectOption('Code review');
  await page.getByLabel('Search tickets').fill('web-5');
  await expect(groups).toHaveText(['Code review (1)']);

  await page.reload();
  await expect(groups).toHaveText(['Code review (1)']);
  await expect(sprint).not.toBeChecked();
  await expect(page.getByLabel('Search tickets')).toHaveValue('web-5');
  await page.getByLabel('Search tickets').fill('nothing like it');
  await expect(page.getByText('No tickets match these filters')).toBeVisible();
  await page.getByRole('button', { name: 'Show all', exact: true }).click();
  await expect(groups).toHaveCount(4);
  await expect(page.getByText(/hidden/)).toHaveCount(0);
});

test('takes over the order of a slow board by itself, and a new one with Refresh (DY-1)', async ({
  app: { page },
  act,
}) => {
  const setWorkflow = (statuses: (typeof workflow)[number][]) =>
    act({ do: 'setWorkflow', site: 'acme', projectKey: 'WEB', type: 'scrum', statuses });
  const [todo, progress, review] = workflow;
  await setWorkflow([todo, review, progress]);
  await act({ do: 'delayBoards', site: 'acme', ms: 5_000 });
  for (const [index, { name, category }] of [progress, review].entries()) {
    await act({
      do: 'addTicket',
      site: 'acme',
      key: `WEB-${index + 1}`,
      summary: name,
      status: name,
      statusCategory: category,
    });
  }
  await connectJira(page, 'Acme Jira', acmeSite);
  await openSection(page, 'Tickets');
  const groups = page.getByRole('main').getByRole('heading', { level: 2 });
  await expect(groups).toHaveCount(2, { timeout: 10_000 });
  await expect(groups).toHaveText(['Code review (1)', 'In progress (1)'], { timeout: 20_000 });

  await act({ do: 'delayBoards', site: 'acme', ms: 0 });
  await setWorkflow([todo, progress, review]);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(groups).toHaveText(['In progress (1)', 'Code review (1)']);

  // A remembered status keeps its name when no ticket has it any more.
  await page.getByLabel('Status').selectOption('Code review');
  await act({
    do: 'addTicket',
    site: 'acme',
    key: 'WEB-2',
    summary: 'Moved on',
    status: progress.name,
    statusCategory: progress.category,
  });
  await page.reload();
  await expect(page.getByText('No tickets match these filters')).toBeVisible();
  await expect(page.getByLabel('Status').locator('option:checked')).toHaveText(
    'Code review (no tickets)',
  );
});

test('says so when a project has no sprints (DY-1)', async ({ app: { page }, act }) => {
  await act({
    do: 'setWorkflow',
    site: 'acme',
    projectKey: 'OPS',
    type: 'kanban',
    statuses: [...workflow],
  });
  await act({ do: 'addTicket', site: 'acme', key: 'OPS-1', summary: 'Rotate keys', sprint: null });
  await connectJira(page, 'Acme Jira', acmeSite);
  await openSection(page, 'Tickets');
  await expect(page.getByText('None of these tickets are in a current sprint')).toBeVisible();
  await expect(page.getByText('OPS has no sprints.')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Show 1 ticket', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Rotate keys' })).toBeVisible();

  // Only projects that lose tickets to the sprint are named, and that leaves the button whole.
  await act({ do: 'addTicket', site: 'acme', key: 'WEB-1', summary: 'In the sprint' });
  await act({ do: 'addTicket', site: 'acme', key: 'WEB-2', summary: 'Not yet', sprint: null });
  for (const projectKey of ['PLATFORM', 'INFRASTRUCTURE']) {
    await act({
      do: 'setWorkflow',
      site: 'acme',
      projectKey,
      type: 'kanban',
      statuses: [...workflow],
    });
    await act({
      do: 'addTicket',
      site: 'acme',
      key: `${projectKey}-1`,
      summary: `On ${projectKey}`,
      sprint: null,
    });
  }
  await page.getByRole('button', { name: 'Refresh' }).click();
  await page.getByRole('switch', { name: 'Current sprint' }).click();
  await expect(
    page.getByText('4 of 5 hidden. INFRASTRUCTURE, OPS, and PLATFORM have no sprints'),
  ).toBeVisible();
  const showAll = page.getByRole('button', { name: 'Show all', exact: true });
  const lines = await showAll.evaluate((button) => {
    const text = document.createTreeWalker(button, NodeFilter.SHOW_TEXT).nextNode();
    const range = document.createRange();
    if (text) range.selectNodeContents(text);
    return range.getClientRects().length;
  });
  expect(lines).toBe(1);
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
  await expect(page.getByText('Can’t read tickets from acme.atlassian.net')).toBeVisible();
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

test('a slow or failing Jira leaves Today and the ticket page usable (SY-7)', async ({
  app: { page },
  act,
}) => {
  await act({ do: 'addTicket', site: 'acme', key: 'WEB-1', summary: 'Slow one' });
  await connectJira(page, 'Acme Jira', acmeSite);
  await openSection(page, 'Tickets');
  await page.getByRole('button', { name: 'Start timer for WEB-1' }).click();
  await page.request.post(`/api/w/${workspaceOf(page)}/notes`, {
    headers: { origin: new URL(page.url()).origin },
    data: { kind: 'blocker', text: 'No staging access', ticketKey: 'WEB-1' },
  });

  await act({ do: 'delay', site: 'acme', ms: 15_000 });
  await openSection(page, 'Today');
  await page.reload();
  await expect(page.getByRole('list', { name: 'Needs you' })).toContainText('No staging access', {
    timeout: 3_000,
  });
  await expect(
    page.getByRole('group', { name: 'Running timer' }).filter({ visible: true }),
  ).toContainText('WEB-1');
  await expect(page.getByText('Loading tickets from acme.atlassian.net')).toBeAttached();
  // A change made here doesn't wait for Jira either.
  await page.getByRole('button', { name: 'Mark done: No staging access' }).click();
  await expect(page.getByRole('list', { name: 'Needs you' })).toHaveCount(0, { timeout: 3_000 });

  await act({ do: 'delay', site: 'acme', ms: 0 });
  await act({ do: 'setOutage', site: 'acme', outage: 'down' });
  await page.goto(`/w/${workspaceOf(page)}/tickets/WEB-1`);
  await expect(page.getByRole('heading', { level: 1, name: 'Slow one' })).toBeVisible();
  await expect(page.getByText('Can’t read tickets from acme.atlassian.net')).toBeVisible();
  await expect(page.getByText('No staging access')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Tracked time' })).toBeVisible();
  await expectAccessible(page);
  await act({ do: 'setOutage', site: 'acme', outage: null });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByLabel('Status')).toBeVisible();
});

test('the same ticket key on two sites opens the right ticket, with its links (DY-1)', async ({
  app: { page },
  act,
}) => {
  await act({ do: 'addTicket', site: 'acme', key: 'WEB-1', summary: 'First site' });
  await act({
    do: 'addTicket',
    site: 'side',
    key: 'WEB-1',
    summary: 'Second site',
    description: 'See https://docs.example.com/spec. Not javascript:alert(1).',
  });
  await connectJira(page, 'Acme Jira', acmeSite);
  await connectJira(page, 'Side Jira', sideSite);
  await openSection(page, 'Tickets');
  await page.getByRole('link', { name: 'Second site' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Second site' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'https://docs.example.com/spec' })).toHaveAttribute(
    'href',
    'https://docs.example.com/spec',
  );
  await expect(page.getByRole('link', { name: /javascript/ })).toHaveCount(0);

  // An address without a site leaves the choice to the user.
  await page.goto(`/w/${workspaceOf(page)}/tickets/WEB-1`);
  await expect(page.getByRole('heading', { name: 'WEB-1 is on 2 sites' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('link', { name: 'First site' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'First site' })).toBeVisible();
});

test('Quick add and the actions of a row cover nothing (DY-6)', async ({ app: { page } }) => {
  for (let number = 1; number <= 12; number += 1) {
    const added = await page.request.post(`/api/w/${workspaceOf(page)}/notes`, {
      headers: { origin: new URL(page.url()).origin },
      data: { kind: 'waiting_on', text: `Answer number ${number}`, followUpDate: '2026-01-05' },
    });
    expect(added.ok()).toBe(true);
  }
  await page.reload();
  const rows = page.getByRole('list', { name: 'Needs you' }).getByRole('listitem');
  await expect(rows).toHaveCount(12);
  await rows.last().scrollIntoViewIfNeeded();
  const row = await rows.last().boundingBox();
  const quickAdd = await page.getByRole('button', { name: /^Quick add/ }).boundingBox();
  if (!row || !quickAdd) throw new Error('Not on the screen');
  expect(quickAdd.y + quickAdd.height).toBeLessThanOrEqual(row.y);
  const done = await rows
    .last()
    .getByRole('button', { name: /^Mark done/ })
    .boundingBox();
  const remove = await rows
    .last()
    .getByRole('button', { name: /^Delete/ })
    .boundingBox();
  expect(done?.y).toBe(remove?.y);
});

test('a ticket on Today shows its title and all its actions', async ({
  app: { page },
  act,
}, testInfo) => {
  const summary =
    'Retry refunds that timed out at the payment provider without charging a customer twice';
  await act({
    ...{ do: 'addTicket', site: 'acme', key: 'WEB-7', summary },
    ...{ status: 'In Progress', statusCategory: 'in_progress' },
  });
  await connectJira(page, 'Acme Jira', acmeSite);
  await openSection(page, 'Today');
  const row = page.getByRole('list', { name: 'Tickets in progress' }).getByRole('listitem');
  const title = row.getByRole('link', { name: summary });
  await expect(title).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('today.png'), fullPage: true });

  const isCut = await title.evaluate((link) => link.scrollHeight > link.clientHeight + 1);
  expect(isCut).toBe(false);
  const boxOf = async (part: typeof row) => {
    const box = await part.boundingBox();
    if (!box) throw new Error('Not on the screen');
    return { ...box, right: box.x + box.width, bottom: box.y + box.height };
  };
  const whole = await boxOf(row);
  const text = await boxOf(title);
  const buttons = await Promise.all((await row.getByRole('button').all()).map(boxOf));
  expect(buttons).toHaveLength(3);
  for (const button of buttons) {
    expect(button.x).toBeGreaterThanOrEqual(whole.x);
    expect(button.right).toBeLessThanOrEqual(whole.right);
    expect(Math.abs(button.y - (buttons[0]?.y ?? 0))).toBeLessThan(8);
    // Under the title on a phone, and beside it where there is room.
    if ((page.viewportSize()?.width ?? 0) < 640) {
      expect(button.y).toBeGreaterThanOrEqual(text.bottom);
      expect(button.height).toBeGreaterThanOrEqual(44);
    } else expect(button.x).toBeGreaterThanOrEqual(text.right);
  }
});

test('ticket page Analyse and Start agent open in Directory mode by default with tailored Work vs Analyse & plan prompts', async ({
  app: { page },
  act,
}) => {
  const workspaceId = workspaceOf(page);
  const origin = new URL(page.url()).origin;
  const machineRes = await page.request.post(`/api/w/${workspaceId}/machines`, {
    headers: { origin },
    data: {
      device: 'laptop',
      login: { user: 'sam', fingerprint: fakeFingerprint('laptop') },
    },
  });
  expect(machineRes.ok()).toBe(true);

  const settingsRes = await page.request.put(`/api/w/${workspaceId}/agent-settings`, {
    headers: { origin },
    data: {
      locationMode: 'directory',
      defaultDirectory: '~/CodingProjects/cogniveil',
      defaultWorktree: true,
      workMode: 'work',
      prPolicy: 'commit_only',
      tool: 'claude',
      choices: {},
    },
  });
  expect(settingsRes.ok()).toBe(true);

  await act({
    do: 'seedProject',
    workspaceId,
    repository: 'acme/cogniveil',
    jiraKeys: ['COG'],
  });
  await act({
    do: 'addTicket',
    site: 'acme',
    key: 'COG-2570',
    summary: 'Harden role-based export guard',
    status: 'In Progress',
    statusCategory: 'in_progress',
    description: 'Only workspace owners may export compliance reports.',
  });
  await connectJira(page, 'Acme Jira', acmeSite);

  await page.goto(`/w/${workspaceId}/tickets/COG-2570`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Harden role-based export guard' }),
  ).toBeVisible();

  // 1. Clicking Analyse opens StartAgentDialog in Directory mode + Analyse & plan + Plan only permissions
  await page.getByRole('button', { name: 'Analyse' }).click();
  const planDialog = page.getByRole('dialog', { name: 'Start an agent' });
  await expect(planDialog.getByLabel('Start under')).toHaveValue('directory');
  await expect(planDialog.getByLabel('Directory')).toHaveValue('~/CodingProjects/cogniveil');
  await expect(planDialog.getByLabel('Working mode')).toHaveValue('plan');
  await expect(planDialog.getByLabel('What it may do')).toHaveValue('plan');
  await expect(planDialog).toContainText('Do not edit files or commit anything yet');
  await planDialog.getByLabel('Prompt').fill('What about exports of archived workspaces?');
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(planDialog).toBeHidden();

  // 2. Clicking Start agent opens StartAgentDialog in Directory mode + Work mode with AGENTS.md, comment cleanup, and commit-without-PR instructions
  await page.getByRole('button', { name: 'Start agent' }).click();
  const workDialog = page.getByRole('dialog', { name: 'Start an agent' });
  await expect(workDialog.getByLabel('Start under')).toHaveValue('directory');
  await expect(workDialog.getByLabel('Directory')).toHaveValue('~/CodingProjects/cogniveil');
  await expect(workDialog.getByLabel('Working mode')).toHaveValue('work');
  // What was written for analysing is not here.
  const prompt = workDialog.getByLabel('Prompt');
  await expect(prompt).toHaveValue(/^COG-2570: Harden role-based export guard/);
  await expect(workDialog).toContainText('AGENTS.md');
  await expect(workDialog).toContainText('remove unnecessary or redundant code comments');
  await expect(workDialog).toContainText('Do not push, and do not open a pull or merge request');

  // 3. The rules follow what is chosen, also after closing it and after changing the prompt.
  const commits = workDialog.getByLabel('Commit & PR');
  await commits.selectOption('auto_pr');
  await expect(workDialog).toContainText('push the branch, and open a pull or merge request');
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Start agent' }).click();
  await expect(commits).toHaveValue('commit_only');
  await expect(workDialog).toContainText('Do not push');
  await expect(workDialog).not.toContainText('push the branch');
  await prompt.fill('Only the export, please.');
  await commits.selectOption('auto_pr');
  await expect(prompt).toHaveValue('Only the export, please.');
  await expect(workDialog).toContainText('push the branch');
  await workDialog.getByRole('button', { name: 'Start agent' }).click();
  await expect(page).toHaveURL(/\/agents\/[^/]+/);
  const agentId = new URL(page.url()).pathname.split('/').at(-1);
  await expect
    .poll(async () => {
      const read = await page.request.get(`/api/w/${workspaceId}/agents/${agentId}`);
      return (await read.json()).folder;
    })
    .not.toBeNull();
});

test('only an explicit choice lets an agent push, and the dialog shows what it is told', async ({
  app: { page },
  act,
}) => {
  const inside = `/api/w/${workspaceOf(page)}`;
  const headers = { origin: new URL(page.url()).origin };
  const machine = await page.request.post(`${inside}/machines`, {
    headers,
    data: { device: 'laptop', login: { user: 'sam', fingerprint: fakeFingerprint('laptop') } },
  });
  expect(machine.ok()).toBe(true);
  await act({ do: 'addTicket', site: 'acme', key: 'WEB-9', summary: 'Guard the export' });
  await connectJira(page, 'Acme Jira', acmeSite);

  const rules = {
    commit_only: 'Do not push, and do not open a pull or merge request.',
    pr_on_approve: 'Ask for my approval before you push or open a pull or merge request.',
    auto_pr: 'push the branch, and open a pull or merge request.',
  };
  const policies = ['commit_only', 'pr_on_approve', 'auto_pr'] as const;
  const dialog = page.getByRole('dialog', { name: 'Start an agent' });
  const commits = dialog.getByLabel('Commit & PR');
  const mode = dialog.getByLabel('Working mode');
  const warning = dialog.getByText(
    'The agent will push and open a pull request without asking you.',
  );
  const open = () => page.getByRole('button', { name: 'Start agent' }).click();
  const expectShown = async (policy: (typeof policies)[number]) => {
    await expect(commits).toHaveValue(policy);
    for (const each of policies) {
      await expect(dialog.getByText(rules[each])).toHaveCount(each === policy ? 1 : 0);
    }
    await expect(warning).toHaveCount(policy === 'auto_pr' ? 1 : 0);
  };

  for (const saved of policies) {
    const settings = await (await page.request.get(`${inside}/agent-settings`)).json();
    const put = await page.request.put(`${inside}/agent-settings`, {
      headers,
      data: { ...settings, prPolicy: saved },
    });
    expect(put.ok()).toBe(true);
    await page.goto(`/w/${workspaceOf(page)}/tickets/WEB-9`);
    await open();
    await expectShown(saved);

    // Another choice is for this start only. Analysing has none, and later work is not pushed.
    const other = saved === 'auto_pr' ? 'commit_only' : 'auto_pr';
    await commits.selectOption(other);
    await expectShown(other);
    await mode.selectOption('plan');
    await expect(commits).toHaveCount(0);
    await expect(warning).toHaveCount(0);
    await expect(dialog.getByText('Do not edit files or commit anything yet.')).toBeVisible();
    for (const each of policies) {
      await expect(dialog.getByText(rules[each])).toHaveCount(each === 'commit_only' ? 1 : 0);
    }
    await mode.selectOption('work');
    await expectShown(other);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await open();
    await expectShown(saved);

    // The hub is asked for what the dialog shows, and adds that text to the prompt.
    const asked = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().endsWith(`${inside}/agents`),
    );
    await dialog.getByRole('button', { name: 'Start agent' }).click();
    expect((await asked).postDataJSON()).toMatchObject({ workMode: 'work', prPolicy: saved });
    await expect(page).toHaveURL(/\/agents\/[^/]+/);
  }

  // The saved choice is for tickets. Other agents only commit.
  await page.goto(`/w/${workspaceOf(page)}/agents`);
  await open();
  await expectShown('commit_only');
});
