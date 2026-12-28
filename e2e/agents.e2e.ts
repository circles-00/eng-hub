import { expect, type Page } from '@playwright/test';
import type { ConversationItem } from '../packages/contracts/src/index';
import { worldFile } from '../packages/testing/src/fakes/forge-world';
import { expectAccessible, openSection } from './app';
import { daysAgo, type Forge, openReviews, setupProjectAndMachine, test } from './forges';

const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;
const terminal = (page: Page) => page.locator('.xterm-rows');
const said = (page: Page) => page.getByRole('region', { name: 'Conversation' });
const switchTerminal = (page: Page) =>
  page.getByRole('button', { name: /^(Terminal|Conversation)$/ }).click();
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
  await expect(said(page)).toContainText(prompt.slice(0, 20));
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
  await expect(said(page)).toContainText('Retry refunds that time out');
  await expect(page.getByText('Working').first()).toBeVisible();
  const id = agentIn(page);

  // It asks, and one press answers.
  await github({ do: 'agent', id, seen: { activity: 'asking' }, question });
  await expect(page.getByRole('region', { name: 'What it asks' })).toContainText('bun test');
  await expectAccessible(page);
  // A press that comes sooner was not meant for it.
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(page.getByText('Working').first()).toBeVisible();
  await switchTerminal(page);
  await expect(terminal(page)).toContainText('Answered: Yes');

  // Every key that a terminal needs has a button.
  for (const key of ['Esc', 'Up', 'Ctrl C', 'Enter']) {
    await page.getByRole('button', { name: key, exact: true }).click();
  }
  await expect
    .poll(() => github({ do: 'agent_told', id }))
    .toMatchObject({ typed: '\u001b\u001b[A\u0003\r' });
  await expectAccessible(page);
  await switchTerminal(page);
  await expect(terminal(page)).toBeHidden();

  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  const prompt = page.getByRole('textbox', { name: 'Prompt' });
  await prompt.fill('Cap it at five');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(prompt).toHaveValue('');
  await expect(said(page)).toContainText('Cap it at five');
  expect(await github({ do: 'agent_told', id })).toMatchObject({
    prompts: ['Retry refunds that time out', 'Cap it at five'],
  });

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

test('no press meant for one question answers the next, in one tab or two', async ({
  app: { page },
  github,
  call,
  connected,
  context,
  isMobile,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const id = await startAgent(page, 'Make some folders');
  // The same words each time, as for the same command twice.
  const later = [2, 3, 4, 5].map((number) => ({ ...question, id: `question-${number}` }));
  const answers = async () => {
    const audit = await call('GET', `/api/w/${connected.workspaceId}/audit`);
    return JSON.stringify(audit).split('"agent_answered"').length - 1;
  };
  await github({ do: 'agent', id, seen: { activity: 'asking' }, question, later });
  const yes = page.getByRole('button', { name: 'Yes', exact: true });
  await expect(yes).toBeVisible();
  // Longer than a double click takes, as a person needs to read it.
  const read = () => page.waitForTimeout(800);
  await read();
  if (isMobile) {
    await yes.tap();
    await page.waitForTimeout(300);
    await yes.tap();
  } else await yes.click({ clickCount: 2, delay: 90 });
  await read();
  expect(await answers()).toBe(1);

  // A slower one, whose second press begins when the next question is already there.
  await yes.click();
  await page.waitForTimeout(400);
  await yes.click();
  await read();
  expect(await answers()).toBe(2);

  // A key that is held down.
  await yes.focus();
  for (let count = 0; count < 12; count += 1) {
    await page.keyboard.down('Enter');
    await page.waitForTimeout(100);
  }
  await page.keyboard.up('Enter');
  await read();
  expect(await answers()).toBe(3);

  // Another tab shows the next question by itself, and both at once answer one.
  const other = await context.newPage();
  await other.goto(page.url());
  const otherYes = other.getByRole('button', { name: 'Yes', exact: true });
  await expect(otherYes).toBeVisible();
  await other.waitForTimeout(800);
  await Promise.all([yes.click(), otherYes.click()]);
  await expect.poll(answers).toBe(4);
  await other.waitForTimeout(2_500);
  await otherYes.click();
  await expect.poll(answers).toBe(5);
  await expect(yes).toBeHidden();
});

test('a prompt that would run in the shell is refused, and its text is kept', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const id = await startAgent(page, 'Look at the refunds');
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  const prompt = page.getByRole('textbox', { name: 'Prompt' });
  await prompt.fill('  !touch file');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Type shell commands in the terminal')).toBeVisible();
  await expect(prompt).toHaveValue('  !touch file');
  await expectAccessible(page);
  expect(await github({ do: 'agent_told', id })).toMatchObject({
    prompts: ['Look at the refunds'],
  });
});

test('the terminal shows every colour, under the content policy of the hub', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const id = await startAgent(page, 'Paint');
  await switchTerminal(page);
  const lines = [
    '',
    '\u001b[38;2;255;100;0mTRUETEXT\u001b[0m',
    '\u001b[48;2;0;90;200mTRUEBACK\u001b[0m',
  ];
  await github({ do: 'agent', id, lines });
  const styleOf = (text: string) =>
    terminal(page)
      .getByText(text)
      .evaluate((element) => {
        const { color, backgroundColor } = getComputedStyle(element);
        return { color, backgroundColor };
      });
  expect(await styleOf('TRUETEXT')).toMatchObject({ color: 'rgb(255, 100, 0)' });
  expect(await styleOf('TRUEBACK')).toMatchObject({ backgroundColor: 'rgb(0, 90, 200)' });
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
  await switchTerminal(page);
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
  await switchTerminal(other);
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
  await expect(terminal(page)).toBeVisible();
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
  await expect(said(page)).toContainText('A retry can refund twice');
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
  await expect(said(page)).toContainText('Fix 2 review findings');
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

test('messages, steps, changes and a plan show the same for every tool, and everything has a button', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  await openSection(page, 'Agents');
  await page.getByRole('button', { name: 'Start agent' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start an agent' });
  await dialog.getByLabel('Prompt').fill('Retry refunds');
  await dialog.getByLabel('Tool').selectOption({ label: 'Codex' });
  await expect(dialog.getByLabel('What it may do').getByRole('option')).toHaveCount(3);
  await dialog.getByRole('button', { name: 'Start agent' }).click();
  await expect(page).toHaveURL(agentPage);
  await expect(page.getByText('Codex in northwind/storefront on laptop')).toBeVisible();
  const id = agentIn(page);
  await github({ do: 'agent_says', id, items: story });
  const view = said(page);
  await expect(view.getByRole('region', { name: 'The agent' }).last()).toContainText('It works.');
  await expect(view.getByRole('region', { name: 'Plan' })).toContainText('Plan, 1 of 3 done');
  await view.getByText('Edit src/refunds/retry.ts').click();
  await expect(view.getByRole('region', { name: /^Changes in/ })).toContainText('cap(attempts)');
  await view.getByText('bun test src/refunds').click();
  await expect(view.getByRole('region', { name: 'Result' })).toContainText('12 pass');
  await expectAccessible(page);

  // Stop, then another mode, which starts it again with the same conversation.
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(view).toContainText('You stopped it here.');
  await page.getByRole('button', { name: 'Ask first' }).click();
  const settings = page.getByRole('dialog', { name: 'Mode and model' });
  await settings.getByLabel('What it may do').selectOption('acceptEdits');
  await expectAccessible(page);
  await settings.getByRole('button', { name: 'Use these' }).click();
  await expect(settings).toBeHidden();
  await expect(page.getByRole('button', { name: 'Edit files freely' })).toBeVisible();
  await expect(view).toContainText('It works.');
  expect(await github({ do: 'agent_told', id })).toMatchObject({
    launch: { permissions: 'acceptEdits', tool: 'codex' },
    prompts: [],
  });

  // A file goes with the next prompt, and a command is only sent when the user sends it.
  await page.getByLabel('Files to attach').setInputFiles({
    name: 'refund log.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('refunded twice'),
  });
  await expect(page.getByRole('list', { name: 'Attached files' })).toContainText('refund log.txt');
  await page.getByRole('textbox', { name: 'Prompt' }).fill('Read this');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('list', { name: 'Attached files' })).toBeHidden();
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  await page.getByRole('button', { name: 'Commands' }).click();
  await page.getByRole('menuitem', { name: /^\/status/ }).click();
  await expect(page.getByRole('textbox', { name: 'Prompt' })).toHaveValue('/status ');
  await page.getByRole('button', { name: 'Send' }).click();
  // Only the terminal shows what this one says.
  await expect(terminal(page)).toContainText('/status');
  expect(await github({ do: 'agent_told', id })).toMatchObject({
    prompts: ['Read this\n\nAttached:\n/files/refund log.txt', '/status'],
  });

  // A conversation that can't be read says so and leads to the terminal.
  await switchTerminal(page);
  await github({ do: 'agent_unreadable', id });
  await expect(view).toContainText("This conversation can't be shown here");
  await view.getByRole('button', { name: 'Show terminal' }).click();
  await expect(terminal(page)).toBeVisible();
});

test('a long conversation opens at its end, and what came before is there on request', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const id = await startAgent(page, 'Go through all of it');
  const items = Array.from({ length: 140 }, (_, at) => ({
    ...{ id: `a${at}`, kind: 'answer' as const },
    text: `Message number ${at}`,
  }));
  await github({ do: 'agent_says', id, items });
  await page.reload();
  await expect(page.getByText('Message number 139')).toBeInViewport();
  await expect(page.getByText('Message number 79')).toHaveCount(0);
  const older = page.getByRole('button', { name: 'Show earlier messages' });
  await older.click();
  await expect(page.getByText('Message number 79')).toBeAttached();
  // What was being read stays where it was.
  await expect(page.getByText('Message number 80')).toBeInViewport();
  await expect(page.getByText('Message number 25')).not.toBeInViewport();
  // Something new does not pull the reader away.
  await github({
    do: 'agent_says',
    id,
    items: [{ id: 'new', kind: 'answer', text: 'The newest' }],
  });
  await expect(page.getByText('The newest')).toBeAttached();
  await expect(page.getByText('The newest')).not.toBeInViewport();
  await page.getByRole('button', { name: 'Latest' }).click();
  await expect(page.getByText('The newest')).toBeInViewport();
});

test('sessions started elsewhere are listed, opened and only stopped after a question', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const { workspaceId } = connected;
  await github({
    ...{ do: 'agent_outside', workspaceId, terminal: 't1', items: story },
    seen: { folder: '/home/sam/storefront/src', doing: 'Tidy the refunds', tool: 'agy' },
  });
  await github({
    ...{ do: 'agent_outside', workspaceId, terminal: 't2' },
    seen: { folder: '/home/sam/notes', doing: 'Sort my notes' },
  });
  await openSection(page, 'Agents');
  await expect(page.getByRole('list', { name: 'In your projects' })).toContainText(
    'Antigravity in northwind/storefront on laptop. Started elsewhere',
  );
  await expect(page.getByRole('list', { name: 'Other on laptop' })).toContainText('Sort my notes');
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Tidy the refunds' }).click();
  await expect(said(page)).toContainText('It works.');
  await page.getByRole('textbox', { name: 'Prompt' }).fill('Go on');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(said(page)).toContainText('Go on');
  expect(await github({ do: 'agent_told', id: 't1' })).toMatchObject({ prompts: ['Go on'] });

  await page.getByRole('button', { name: 'Stop', exact: true }).last().click();
  await expect(said(page)).toContainText('You stopped it here.');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Remove agent' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Stop agent' }).click();
  const stopping = page.getByRole('dialog', { name: 'Stop this agent?' });
  await expect(stopping).toContainText('The hub did not start it');
  await stopping.getByRole('button', { name: 'Stop agent' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Agents' })).toBeVisible();
  await expect(page.getByText('Tidy the refunds')).toBeHidden();
  await expect(page.getByText('Sort my notes')).toBeVisible();
});

const story: ConversationItem[] = [
  {
    id: 'plan',
    kind: 'plan',
    steps: [
      { text: 'Read how refunds are sent', state: 'done' },
      { text: 'Cap the number of retries', state: 'now' },
      { text: 'Run the tests', state: 'open' },
    ],
  },
  { id: 's0', kind: 'answer', text: 'Refunds are sent once, and a timeout loses them.' },
  {
    ...{ id: 's1', kind: 'step', title: 'Edit src/refunds/retry.ts', state: 'done' },
    ...{ input: null, output: null, cut: false },
    changes: [
      {
        ...{ path: 'src/refunds/retry.ts', status: 'modified' },
        patch:
          '@@ -8,3 +8,3 @@\n export async function refund(id: string) {\n-  await sendRefund(id);\n+  await retry(() => sendRefund(id), cap(attempts));\n }',
      },
    ],
  },
  {
    ...{ id: 's2', kind: 'step', title: 'bun test src/refunds', state: 'done', changes: [] },
    ...{ input: 'bun test src/refunds', output: '12 pass\n0 fail', cut: false },
  },
  { id: 's3', kind: 'answer', text: 'It works. A refund is now tried **five times** at most.' },
];

const diffOf = (path: string, before: string, after: string) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,3 +1,3 @@\n export async function refund(id: string) {\n-  ${before}\n+  ${after}\n }\n`;
