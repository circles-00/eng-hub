import { expect, type Page } from '@playwright/test';
import { worldFile } from '../packages/testing/src/fakes/forge-world';
import { expectAccessible, openSection } from './app';
import { daysAgo, type Forge, openReviews, setupProjectAndMachine, test } from './forges';

const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;
const terminal = (page: Page) => page.locator('.xterm-rows');
const agentIn = (page: Page) => new URL(page.url()).pathname.split('/').at(-1) ?? '';
const agentPage = /\/agents\/[^/?]+$/;

const question = {
  id: 'question-1',
  text: 'Bash command\n\n  bun test src/refunds\n  Run the tests of refunds\n\nDo you want to proceed?',
  options: [
    { key: '1', label: 'Yes' },
    { key: '2', label: "Yes, and don't ask again for bun test commands in this folder" },
    { key: '3', label: 'No, and tell Claude what to do differently' },
  ],
};

/** The fake GitHub knows a repository once it has a change. */
async function addChange(github: Forge): Promise<number> {
  const patch = '@@ -1 +1 @@\n-await sendRefund(id);\n+await retry(id);';
  const added = await github({
    do: 'add',
    change: {
      repository: 'northwind/storefront',
      number: 1284,
      title: 'Retry failed refunds',
      files: [worldFile('src/retry.ts', patch)],
    },
    request: { at: daysAgo(1) },
  });
  return (added as { number: number }).number;
}

async function startAgent(page: Page, prompt: string) {
  await openSection(page, 'Agents');
  await page.getByRole('button', { name: 'Start agent' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start an agent' });
  await dialog.getByLabel('Prompt').fill(prompt);
  await dialog.getByRole('button', { name: 'Start agent' }).click();
  await expect(page).toHaveURL(agentPage);
  await expect(terminal(page)).toContainText(prompt.slice(0, 20));
  return agentIn(page);
}

test('an agent is started, answered, told more, looked at and removed', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await openSection(page, 'Agents');
  await expect(page.getByText('No agents yet')).toBeVisible();
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  await page.reload();

  // What is typed is kept, and asking first is the choice unless the user takes another.
  await page.getByRole('button', { name: 'Start agent' }).click();
  const starting = page.getByRole('dialog', { name: 'Start an agent' });
  await starting.getByLabel('Prompt').fill('Retry refunds that time out');
  await expect(starting.getByLabel('What it may do')).toHaveValue('manual');
  await expect(starting.getByLabel('Machine')).toHaveValue(/.+/);
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Start agent' }).click();
  await expect(starting.getByLabel('Prompt')).toHaveValue('Retry refunds that time out');
  await starting.getByRole('button', { name: 'Start agent' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Retry refunds that time out');
  await expect(terminal(page)).toContainText('> Retry refunds that time out');
  await expect(page.getByText('Working')).toBeVisible();
  const id = agentIn(page);

  // It asks, and one press answers.
  await github({ do: 'agent', id, seen: { activity: 'asking' }, question });
  await expect(page.getByRole('region', { name: 'What it asks' })).toContainText('bun test');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(terminal(page)).toContainText('Answered: Yes');
  await expect(page.getByText('Working')).toBeVisible();

  // On a phone there are a box and keys, and elsewhere the terminal itself takes them.
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  const prompt = page.getByRole('textbox', { name: 'Prompt' });
  if (await prompt.isVisible()) {
    await prompt.fill('Cap it at five');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(prompt).toHaveValue('');
    expect(await github({ do: 'agent_told', id })).toMatchObject({
      prompts: ['Retry refunds that time out', 'Cap it at five'],
    });
    for (const key of ['Esc', 'Up', 'Ctrl C', 'Enter']) {
      await page.getByRole('button', { name: key, exact: true }).click();
    }
    await expect
      .poll(() => github({ do: 'agent_told', id }))
      .toMatchObject({ typed: '\u001b\u001b[A\u0003\r' });
  } else {
    await page.locator('.xterm-screen').click();
    await page.keyboard.type('Cap it at five');
    await page.keyboard.press('Enter');
    await expect
      .poll(() => github({ do: 'agent_told', id }))
      .toMatchObject({ typed: 'Cap it at five\r' });
  }

  // Its changes open in the viewer for reviews, and comments go back as one prompt.
  const { folder } = await call('GET', `/api/w/${connected.workspaceId}/agents/${id}`);
  await github({
    do: 'agent_files',
    folder,
    work: {
      diff: diffOf(
        'src/refunds/retry.ts',
        'await sendRefund(id);',
        'await retry(() => refund(id));',
      ),
      uncommitted: ['src/refunds/retry.ts'],
      ignored: ['node_modules/'],
      commits: [{ id: 'c'.repeat(40), title: 'Add a retry helper' }],
    },
  });
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  if (isNarrow(page)) await page.getByRole('link', { name: 'Changes' }).click();
  const changes = page.getByRole('region', { name: 'Changes of the agent' });
  await expect(changes).toContainText('retry(() => refund(id))');
  await expect(page.getByText('1 file, +1 −1, 1 commit, and some not committed')).toBeVisible();
  await changes.getByRole('button', { name: 'Comment on the file' }).click();
  await page.getByLabel('Comment on whole file').fill('Name the helper after what it retries.');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Send 1 comment to the agent' }).click();
  const sending = page.getByRole('dialog', { name: 'Send your comments' });
  await expect(sending.getByLabel('Prompt')).toHaveValue(/src\/refunds\/retry\.ts, whole file/);
  await sending.getByRole('button', { name: 'Send to the agent' }).click();
  await expect(sending).toBeHidden();
  await expect(page.getByLabel('Comment on whole file')).toBeHidden();
  const { prompts } = (await github({ do: 'agent_told', id })) as { prompts: string[] };
  expect(prompts.at(-1)).toContain('Name the helper after what it retries.');
  if (isNarrow(page)) await page.goBack();

  // Removing names all that would be lost, and starts on Cancel.
  await page.getByRole('button', { name: 'Stop or remove' }).click();
  await page.getByRole('menuitem', { name: 'Remove agent' }).click();
  const removing = page.getByRole('dialog', { name: 'Remove this agent?' });
  await expect(removing).toContainText('ccccccc Add a retry helper');
  await expect(removing).toContainText('src/refunds/retry.ts');
  await expect(removing).toContainText('agent/retry-refunds-that-time-out');
  await expectAccessible(page);
  // Something new since then stops it.
  await github({ do: 'agent_files', folder, work: { uncommitted: ['new.ts'] } });
  await removing.getByRole('button', { name: 'Remove agent and worktree' }).click();
  await expect(removing).toContainText('Its files changed since you looked');
  await removing.getByRole('button', { name: 'Look again' }).click();
  await expect(removing).toContainText('new.ts');
  await removing.getByRole('button', { name: 'Remove agent and worktree' }).click();
  await expect(page.getByText('No agents yet')).toBeVisible();
  await openSection(page, 'Audit log');
  await expect(page.getByText('Removed an agent')).toBeVisible();
});

test('the terminal comes back whole, and is as large as whoever uses it wants', async ({
  app: { page },
  github,
  call,
  connected,
  context,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const id = await startAgent(page, 'Look at the refunds');
  await github({ do: 'agent', id, lines: ['one', 'two', 'three'] });
  await expect(terminal(page)).toContainText('three');

  await github({ do: 'laptop_sleeps', asleep: true });
  await expect(page.getByText('laptop does not answer')).toBeVisible();
  await expect(page.getByText('Connecting to laptop')).toBeVisible();
  await expectAccessible(page);
  await github({ do: 'agent', id, lines: ['said while away'] });
  await github({ do: 'laptop_sleeps', asleep: false });
  await expect(terminal(page)).toContainText('said while away');
  expect((await terminal(page).innerText()).match(/said while away/g)).toHaveLength(1);

  // A smaller page on the same agent decides the size while it is used, and gives it back.
  const sizeNow = async () =>
    ((await github({ do: 'agent_told', id })) as { size: { columns: number } }).size.columns;
  const own = await sizeNow();
  const other = await context.newPage();
  await other.setViewportSize({ width: 360, height: 640 });
  await other.goto(page.url());
  await expect(terminal(other)).toContainText('said while away');
  await expect.poll(sizeNow).toBeLessThan(own);
  await expect(terminal(page)).toContainText('said while away');
  await other.close();
  await expect.poll(sizeNow).toBe(own);

  if (!isNarrow(page)) {
    // Pasted text presses no keys. Tab belongs to the terminal, so another key leaves it.
    await page.locator('.xterm-screen').click();
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData('text/plain', 'first\nsecond');
      document.activeElement?.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
    await expect
      .poll(() => github({ do: 'agent_told', id }))
      .toMatchObject({ typed: 'first\nsecond' });
    await page.keyboard.press('F6');
    await expect(page.locator('.xterm-helper-textarea')).not.toBeFocused();
  }

  // It ends by itself, and goes on where it was.
  await github({ do: 'agent_ends', id });
  await expect(page.getByText('Stopped').first()).toBeVisible();
  await page.getByRole('button', { name: 'Continue agent' }).click();
  await expect(terminal(page)).toContainText('It goes on.');
});

test('a finding starts an agent in a worktree of its own', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  const number = await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  await openReviews(page);
  await page.getByRole('link', { name: 'Retry failed refunds' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Retry failed refunds' })).toBeVisible();
  const text = 'A retry can refund twice.';
  await github({ do: 'find', number, findings: [{ text, explanation: 'No idempotency key.' }] });
  await page.reload();
  const finding = page.getByRole('button', { name: text }).first();
  await finding.click();
  await page.getByRole('button', { name: 'Fix this' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Start an agent' });
  await expect(dialog.getByLabel('Prompt')).toHaveValue(/A retry can refund twice/);
  await expect(dialog.getByLabel('Work in a new worktree')).toBeDisabled();
  await expect(dialog.getByLabel('Work in a new worktree')).toBeChecked();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Start agent' }).click();
  await expect(page).toHaveURL(agentPage);
  await expect(terminal(page)).toContainText('A retry can refund twice');
  await page.getByRole('link', { name: 'Its review' }).click();
  await finding.click();
  await expect(page.getByRole('link', { name: 'Open its agent' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'View its diff' }).first()).toBeVisible();
});

test('multiple findings start one agent in a worktree and link to both agent and diff', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  const number = await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  await openReviews(page);
  await page.getByRole('link', { name: 'Retry failed refunds' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Retry failed refunds' })).toBeVisible();

  const first = 'A retry can refund twice.';
  const second = 'Backoff delay is unbounded.';
  const third = 'Rename helper variable for clarity.';
  await github({
    do: 'find',
    number,
    findings: [
      { text: first, severity: 'critical', explanation: 'No idempotency key.' },
      { text: second, severity: 'not_blocking', explanation: 'Cap the delay at 30 seconds.' },
      { text: third, severity: 'nit' },
    ],
  });
  await page.reload();

  // Select two of the three findings from the comments sidebar / panel and edit the prompt.
  await page.getByRole('button', { name: 'Fix findings' }).click();
  await expectAccessible(page);
  const fixList = page.getByRole('list', { name: 'Findings to fix' });
  await fixList.getByRole('checkbox', { name: first }).check();
  await fixList.getByRole('checkbox', { name: second }).check();
  await page.getByRole('button', { name: 'Fix 2 findings' }).click();

  const dialog = page.getByRole('dialog', { name: 'Start an agent' });
  const promptField = dialog.getByLabel('Prompt');
  await expect(promptField).toHaveValue(/Fix 2 review findings in northwind\/storefront/);
  await expect(promptField).toHaveValue(/A retry can refund twice/);
  await expect(promptField).toHaveValue(/Backoff delay is unbounded/);
  await expect(promptField).not.toHaveValue(/Rename helper variable/);
  await expect(dialog.getByLabel('Work in a new worktree')).toBeDisabled();
  await expect(dialog.getByLabel('Work in a new worktree')).toBeChecked();
  await expectAccessible(page);

  const edited = `${await promptField.inputValue()}\n\nAdd a unit test for the cap.`;
  await promptField.fill(edited);
  await dialog.getByRole('button', { name: 'Start agent' }).click();
  await expect(page).toHaveURL(agentPage);
  const id = agentIn(page);
  await expect(terminal(page)).toContainText('Fix 2 review findings');
  expect(await github({ do: 'agent_told', id })).toMatchObject({
    prompts: [expect.stringContaining('Add a unit test for the cap.')],
  });

  // Give the agent a diff, hide the Changes panel on desktop, then follow "View its diff" from the finding.
  const { folder } = await call('GET', `/api/w/${connected.workspaceId}/agents/${id}`);
  await github({
    do: 'agent_files',
    folder,
    work: {
      diff: diffOf(
        'src/retry.ts',
        'await retry(id);',
        'await retry(id, { key: idempotencyKey, maxDelayMs: 30_000 });',
      ),
      uncommitted: ['src/retry.ts'],
    },
  });
  if (!isNarrow(page)) {
    await page.getByRole('button', { name: 'Hide changes' }).click();
    await expect(page.getByRole('region', { name: 'Changes of the agent' })).toBeHidden();
  }

  await page.getByRole('link', { name: 'Its review' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Retry failed refunds' })).toBeVisible();

  // Both selected findings link to the agent and its resulting diff; the unselected one still offers Fix this.
  await page.getByRole('button', { name: first }).first().click();
  await expect(page.getByRole('link', { name: 'Open its agent' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'View its diff' }).first()).toBeVisible();

  await page.getByRole('button', { name: third }).first().click();
  await expect(page.getByRole('button', { name: 'Fix this' }).first()).toBeVisible();

  await page.getByRole('button', { name: second }).first().click();
  await expect(page.getByRole('link', { name: 'Open its agent' }).first()).toBeVisible();
  const diffLink = page.getByRole('link', { name: 'View its diff' }).first();
  await expect(diffLink).toBeVisible();
  await expectAccessible(page);

  await diffLink.click();
  await expect(page).toHaveURL(new RegExp(`/agents/${id}\\?show=changes$`));
  const changes = page.getByRole('region', { name: 'Changes of the agent' });
  await expect(changes).toContainText('maxDelayMs: 30_000');
});

const diffOf = (path: string, before: string, after: string) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,3 +1,3 @@\n export async function refund(id: string) {\n-  ${before}\n+  ${after}\n }\n`;
