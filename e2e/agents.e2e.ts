import { expect, type Page } from '@playwright/test';
import type { AgentQuestion, ConversationItem } from '../packages/contracts/src/index';
import { worldFile } from '../packages/testing/src/fakes/forge-world';
import { expectAccessible, openSection } from './app';
import { daysAgo, type Forge, openReviews, setupProjectAndMachine, test } from './forges';

const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 0) < 1024;
const terminal = (page: Page) => page.locator('.xterm-rows');
const said = (page: Page) => page.getByRole('region', { name: 'Conversation' });
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 640;
const promptBox = (page: Page) => page.getByLabel('Prompt');

/** Overflow menu on the agent header (About, Stop, Remove, plus view switches on phones). */
const openMenu = (page: Page) =>
  page
    .getByRole('main')
    .getByRole('button', { name: /^More$/ })
    .click();

async function switchTerminal(page: Page) {
  const name = /^(Terminal|Conversation)$/;
  if (isPhone(page)) {
    await openMenu(page);
    await page.getByRole('menuitem', { name }).click();
  } else await page.getByRole('button', { name }).click();
}

async function openChanges(page: Page) {
  if (isPhone(page)) {
    await openMenu(page);
    await page.getByRole('menuitem', { name: 'Changes' }).click();
  } else if (isNarrow(page)) await page.getByRole('link', { name: 'Changes' }).click();
}

/** Where a phone tells what the agent is for. */
async function openAbout(page: Page) {
  if (!isPhone(page)) return;
  await openMenu(page);
  await page.getByRole('menuitem', { name: 'About this agent' }).click();
}

async function openCommands(page: Page) {
  if (isPhone(page)) await page.getByRole('button', { name: 'More to send' }).click();
  await page.getByRole('button', { name: 'Commands' }).click();
}
/** What the user wrote to start it, and under it the rules that the dialog showed. */
const withRules = (prompt: string) =>
  expect.stringMatching(new RegExp(`^${prompt}\\n\\nHow to work:[^]*Do not push`));
const agentIn = (page: Page) => new URL(page.url()).pathname.split('/').at(-1) ?? '';
const agentPage = /\/agents\/[^/?]+(\?from=.+)?$/;

const question: AgentQuestion = {
  id: 'question-1',
  kind: 'question',
  text: 'Bash command\n\n  bun test src/refunds\n  Run the tests of refunds\n\nDo you want to proceed?',
  options: [
    { key: '1', label: 'Yes' },
    { key: '2', label: "Yes, and don't ask again for bun test commands in this folder" },
    { key: '3', label: 'No, and tell Claude what to do differently' },
  ].map((option) => ({ ...option, detail: null, isCurrent: false })),
  actions: [],
  leftOut: [],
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
  const prompt = promptBox(page);
  await prompt.fill('Cap it at five');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(prompt).toHaveValue('');
  await expect(said(page)).toContainText('Cap it at five');
  expect(await github({ do: 'agent_told', id })).toMatchObject({
    prompts: [withRules('Retry refunds that time out'), 'Cap it at five'],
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
  await openChanges(page);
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
  await openMenu(page);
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
  // Time only passes here when the test says so, so a slow computer changes nothing.
  await page.clock.install();
  await page.reload();
  await expect(yes).toBeVisible();
  await page.clock.pauseAt(Date.now() + 60_000);
  const pass = (ms: number) => page.clock.runFor(ms);
  /** Which questions a tab has been given. */
  const watch = (tab: Page) => {
    const given = new Set<string>();
    tab.on('response', async (response) => {
      if (!response.url().endsWith('/question') || !response.ok()) return;
      const { question } = await response.json().catch(() => ({ question: null }));
      if (question) given.add(question.id);
    });
    return async (number: number, step = 1) => {
      await expect
        .poll(async () => {
          await pass(step);
          return given.has(`question-${number}`);
        })
        .toBe(true);
      // It is drawn.
      await expect(yes).not.toHaveAttribute('aria-busy', 'true');
      await pass(5);
    };
  };
  const shows = watch(page);
  // Longer than a double click takes, as a person needs to read it.
  const read = () => pass(800);
  await read();
  if (isMobile) {
    await yes.tap();
    await shows(2);
    await pass(300);
    await yes.tap();
  } else {
    await yes.click({ clickCount: 2, delay: 90 });
    await shows(2);
  }
  await read();
  expect(await answers()).toBe(1);

  // A slower one, whose second press begins when the next question is already there.
  await yes.click();
  await shows(3);
  await pass(400);
  await yes.click();
  await read();
  expect(await answers()).toBe(2);

  // A key that is held down.
  await yes.focus();
  await page.keyboard.down('Enter');
  await shows(4);
  for (let count = 0; count < 12; count += 1) {
    await page.keyboard.down('Enter');
    await pass(100);
  }
  await page.keyboard.up('Enter');
  await read();
  expect(await answers()).toBe(3);

  // Another tab shows the next question by itself, and both at once answer one.
  const other = await context.newPage();
  const otherShows = watch(other);
  await other.goto(page.url());
  const otherYes = other.getByRole('button', { name: 'Yes', exact: true });
  await otherShows(4, 50);
  await expect(otherYes).toBeVisible();
  await read();
  await Promise.all([yes.click(), otherYes.click()]);
  await expect.poll(answers).toBe(4);
  await otherShows(5, 100);
  await read();
  await otherYes.click();
  await expect.poll(answers).toBe(5);
  await page.clock.resume();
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
  const prompt = promptBox(page);
  await prompt.fill('  !touch file');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Type shell commands in the terminal')).toBeVisible();
  await expect(prompt).toHaveValue('  !touch file');
  await expectAccessible(page);
  expect(await github({ do: 'agent_told', id })).toMatchObject({
    prompts: [withRules('Look at the refunds')],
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
  await openAbout(page);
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

  await openAbout(page);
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
  await expect(page).toHaveURL(new RegExp(`/agents/${id}\\?show=changes&from=.+$`));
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
  await openAbout(page);
  await expect(page.getByText('Codex in northwind/storefront on laptop')).toBeVisible();
  if (isPhone(page)) await page.keyboard.press('Escape');
  const id = agentIn(page);
  await github({ do: 'agent_says', id, items: story });
  const view = said(page);
  await expect(view.getByRole('region', { name: 'The agent' }).last()).toContainText('It works.');
  await expect(view.getByRole('region', { name: 'Plan' })).toContainText('Plan, 1 of 3 done');
  await expect(view.getByRole('region', { name: /^Changes in/ })).toContainText('cap(attempts)');
  await view.getByText('bun test src/refunds').click();
  await expect(view.getByRole('region', { name: 'Result' })).toContainText('12 pass');
  await expectAccessible(page);

  // Stop, then another mode, which starts it again with the same conversation.
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(view).toContainText('You stopped it here.');
  await page.getByRole('button', { name: /^Ask first/ }).click();
  const settings = page.getByRole('dialog', { name: 'Mode and model' });
  await settings.getByLabel('What it may do').selectOption('acceptEdits');
  await expectAccessible(page);
  await settings.getByRole('button', { name: 'Use these' }).click();
  await expect(settings).toBeHidden();
  await expect(page.getByRole('button', { name: /^Edit files freely/ })).toBeVisible();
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
  await promptBox(page).fill('Read this');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  // It leaves the box, and shows with the message.
  await expect(page.getByRole('list', { name: 'Attached files' })).toHaveCount(1);
  await expect(view.getByRole('list', { name: 'Attached files' })).toContainText('refund log.txt');
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  await github({ do: 'agent_commands', opens: { '/status': 'Model: gpt-6-luna' } });
  await openCommands(page);
  await page.getByRole('option', { name: /^\/status/ }).click();
  await expect(promptBox(page)).toHaveValue('/status ');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  // Only its screen has what this one says.
  await expect(view.getByRole('region', { name: 'What the command showed' })).toContainText(
    'Model: gpt-6-luna',
  );
  expect(await github({ do: 'agent_told', id })).toMatchObject({
    prompts: [
      expect.stringMatching(/^Read this\n\nAttached:\n\/home\/sam\/.+\/refund log\.txt$/),
      '/status',
    ],
  });

  // A conversation that can't be read says so and leads to the terminal.
  await github({ do: 'agent_unreadable', id });
  await expect(view).toContainText("This conversation can't be shown here");
  await view.getByRole('button', { name: 'Show terminal' }).click();
  await expect(terminal(page)).toBeVisible();
});

test('pictures that go with a message are still there after a reload, and say why when not', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const id = await startAgent(page, 'Look at the refund page');
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  const buffer = await page.screenshot();
  const png = { name: 'refund page.png', mimeType: 'image/png', buffer };
  const page2 = { name: 'page.png', mimeType: 'image/png', buffer: Buffer.from('<svg></svg>') };
  await page.getByLabel('Files to attach').setInputFiles([png, page2]);
  const box = page.getByRole('list', { name: 'Attached files' });
  const isDrawn = (picture: ReturnType<Page['locator']>) =>
    picture.evaluate((image: HTMLImageElement) => image.naturalWidth > 0);
  await expect.poll(() => isDrawn(box.locator('img').first())).toBe(true);
  await expect(box).toContainText('Image #2It is no picture that can be shown.');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Leave out Image #2' }).click();
  await expect(promptBox(page)).toHaveValue('[Image #1] ');
  // What waits to be sent also has its picture after a reload.
  await page.reload();
  await expect.poll(() => isDrawn(box.locator('img').first())).toBe(true);
  await promptBox(page).pressSequentially('Why is this empty?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const messages = said(page).getByRole('region', { name: 'You' });
  const message = messages.filter({ hasText: 'Why is this empty?' });
  await expect(message).toContainText('Why is this empty?');
  await page.reload();
  await expect.poll(() => isDrawn(message.locator('img'))).toBe(true);
  await message.getByRole('button', { name: 'Image #1' }).click();
  const whole = page.getByRole('dialog', { name: 'Image #1' });
  await expect.poll(() => isDrawn(whole.getByRole('img', { name: 'Image #1' }))).toBe(true);
  await expectAccessible(page);
  await page.keyboard.press('Escape');

  // One that is gone keeps its place in the text.
  const text = 'Compare [Image #1: old.png] with this';
  await github({ do: 'agent_says', id, items: [{ id: 'old', kind: 'prompt', text }] });
  const old = messages.last();
  await expect(old).toContainText('This picture is no longer on laptop.');
  await expect(old).toContainText('with this');
  await expect(old.getByRole('button')).toHaveCount(0);
  await expectAccessible(page);

  // While the machine sleeps it says so, and the picture comes back with the machine.
  await page.getByLabel('Files to attach').setInputFiles(png);
  await expect.poll(() => isDrawn(box.locator('img').first())).toBe(true);
  await github({ do: 'laptop_sleeps', asleep: true });
  await page.reload();
  const waiting = page.getByRole('listitem').filter({ hasText: 'Image #1' });
  await expect(waiting).toContainText('laptop does not answer');
  await expect(page.getByText('laptop does not answer', { exact: true })).toBeVisible();
  await github({ do: 'laptop_sleeps', asleep: false });
  await expect.poll(() => isDrawn(message.locator('img'))).toBe(true);
  await expect.poll(() => isDrawn(waiting.locator('img'))).toBe(true);
});

test('each picture keeps its number and its place, whatever comes, goes or fails meanwhile', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const id = await startAgent(page, 'Look at the refund page');
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  const buffer = await page.screenshot();
  const png = (name: string) => ({ name, mimeType: 'image/png', buffer });
  const picker = page.getByLabel('Files to attach');
  const box = promptBox(page);
  const chips = page.getByRole('list', { name: 'Attached files' }).last().getByRole('listitem');
  const leaveOut = (number: number) =>
    page.getByRole('button', { name: `Leave out Image #${number}` }).click();
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const lastPrompt = async () => {
    const told = (await github({ do: 'agent_told', id })) as { prompts: string[] };
    return told.prompts.at(-1);
  };
  await page.route('**/files', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await (route.request().postData()?.includes('"bad') ? route.abort() : route.continue());
  });

  // Typing goes on in the middle of the text while three are on their way.
  await box.fill('compare these now');
  await box.evaluate((area: HTMLTextAreaElement) => area.setSelectionRange(10, 10));
  await picker.setInputFiles([png('a.png'), png('b.png'), png('c.png')]);
  await box.pressSequentially('and say why ', { delay: 100 });
  await expect(chips).toHaveCount(3);
  const typed = 'and say why now';
  await expect(box).toHaveValue(`compare these [Image #1] [Image #2] [Image #3] ${typed}`);
  await leaveOut(1);
  await expect(chips).toHaveText([/Image #2/, /Image #3/]);
  // Also after a reload, and once it is sent nothing of it is left.
  await page.reload();
  await expect(box).toHaveValue(`compare these [Image #2] [Image #3] ${typed}`);
  await send.click();
  await expect(box).toHaveValue('');
  expect(await lastPrompt()).toMatch(
    /^compare these \[Image #2: \S+\/b\.png\] \[Image #3: \S+\/c\.png\] and say why now$/,
  );

  // Two that are pasted right after each other, and one that is left out while the next is on its way.
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  await page.reload();
  const paste = () =>
    box.evaluate((area, data) => {
      const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
      area.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
    }, buffer.toString('base64'));
  await box.focus();
  await paste();
  await page.waitForTimeout(100);
  await paste();
  await expect(box).toHaveValue('[Image #1] [Image #2] ');
  await expect(chips).toHaveCount(1);
  await leaveOut(1);
  await expect(chips).toHaveText([/Image #2/]);
  await expect(box).toHaveValue('[Image #2] ');

  // One that fails is named, and the others still come.
  await picker.setInputFiles([png('bad.png'), png('good.png')]);
  await expect(box).toHaveValue('[Image #2] [Image #3] [Image #4] ');
  await expect(page.getByText('Not attached: bad.png')).toBeVisible();
  await expect(chips).toHaveText([/Image #2/, /Image #4/]);
  await expect(box).toHaveValue('[Image #2] [Image #4] ');
  await expectAccessible(page);
  await send.click();
  await expect(box).toHaveValue('');
  expect(await lastPrompt()).toMatch(/^\[Image #2: \S+\.png\] \[Image #4: \S+\/good\.png\]$/);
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
  await page.getByRole('button', { name: 'Jump to latest' }).click();
  await expect(page.getByText('The newest')).toBeInViewport();

  // Leaving and coming back leads to what was being read, with what was typed.
  await page.getByText('Message number 90').scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
  await promptBox(page).fill('Not sent yet');
  await page.getByRole('link', { name: 'Back to agents' }).click();
  await page.getByRole('link', { name: 'Go through all of it' }).click();
  await expect(page.getByText('Message number 90')).toBeInViewport();
  await expect(page.getByText('The newest')).not.toBeInViewport();
  await expect(promptBox(page)).toHaveValue('Not sent yet');
});

test('what is sent while it works waits, is sent now or taken back, and goes there once', async ({
  app: { page },
  github,
  call,
  connected,
  context,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const id = await startAgent(page, 'Go');
  const told = async () =>
    ((await github({ do: 'agent_told', id })) as { prompts: string[] }).prompts;
  const prompt = promptBox(page);
  const waiting = page.getByRole('region', { name: 'Waiting messages' });
  const queue = async (text: string) => {
    await prompt.fill(text);
    await page.getByRole('button', { name: 'Queue', exact: true }).click();
    await expect(prompt).toHaveValue('');
  };
  await expect(page.getByText('Working').first()).toBeVisible();
  const long = `first, ${'and then the refunds of last month, '.repeat(6)}and tell me`;
  await queue(long);
  await expect(waiting).toContainText('first');
  await expect(waiting).toContainText('Waiting');
  await queue('second');
  await queue('third');
  await expect(waiting).toContainText('3 messages wait');
  await expect(waiting.getByRole('listitem')).toHaveCount(0);
  await expectAccessible(page);
  await waiting.getByRole('button', { name: '3 messages wait' }).click();
  await expect(waiting.getByRole('listitem')).toHaveCount(3);
  expect(await told()).toEqual([withRules('Go')]);
  await page.waitForTimeout(700);

  // A long one opens on a press. None passes the one before it, so only the first has a button.
  const row = waiting
    .getByRole('listitem')
    .first()
    .getByRole('button', { name: /^first/ });
  const heightOf = async () => (await row.boundingBox())?.height ?? 0;
  expect(await heightOf()).toBeLessThan(50);
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(heightOf).toBeGreaterThan(60);
  await row.click();
  await expect(waiting.getByRole('button', { name: /^Send now/ })).toHaveCount(1);

  // Taken back into the box, and another one sent now by two tabs at once.
  await waiting.getByRole('button', { name: 'Take back: third' }).click();
  await expect(prompt).toHaveValue('third');
  await prompt.fill('');
  const other = await context.newPage();
  await other.goto(page.url());
  const now = (where: Page) => where.getByRole('button', { name: /^Send now: first/ });
  await expect(now(other)).toBeVisible();
  await other.waitForTimeout(800);
  const press = (where: Page) =>
    now(where)
      .click({ timeout: 2_000 })
      .catch(() => 'It was gone already');
  await Promise.all([press(page), press(other)]);
  await expect.poll(told).toEqual([withRules('Go'), long]);
  await expect(waiting.getByRole('listitem')).toHaveCount(1);
  await other.close();

  // The rest goes by itself once the agent is done, and then it works on that.
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  await expect.poll(told).toEqual([withRules('Go'), long, 'second']);
  await expect(waiting).toBeHidden();

  // What is typed can go now too.
  await prompt.fill('right away');
  await page.getByRole('button', { name: 'Send now', exact: true }).click();
  await expect.poll(told).toEqual([withRules('Go'), long, 'second', 'right away']);

  // Nothing that waits answers a question, and sending now is not offered then.
  await queue('after the question');
  const asks = {
    ...question,
    text: `${'bun test src/refunds\n'.repeat(60)}Do you want to proceed?`,
  };
  await github({ do: 'agent', id, seen: { activity: 'asking' }, question: asks });
  const asked = page.getByRole('region', { name: 'What it asks' });
  await expect(asked).toBeVisible();
  // However long it is, all that can be pressed is in sight, and it says that there is more.
  const more = page.getByRole('button', { name: 'More below' });
  await expect(more).toBeInViewport({ ratio: 1 });
  for (const name of ['Yes', 'No, and tell Claude what to do differently', 'Stop']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
  await more.click();
  await expect.poll(() => asked.evaluate(({ scrollTop }) => scrollTop)).toBeGreaterThan(20);
  await asked.evaluate((box) => box.scrollTo({ top: box.scrollHeight }));
  await expect(more).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Send now/ })).toHaveCount(0);
  await page.waitForTimeout(700);
  expect(await told()).toHaveLength(4);
  await page.getByRole('button', { name: 'Yes', exact: true }).click();
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  await expect.poll(told).toHaveLength(5);
});

test('Enter sends or queues with a keyboard, and makes a new line with a finger', async ({
  app: { page },
  github,
  call,
  connected,
  hasTouch,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const id = await startAgent(page, 'Go');
  const told = async () =>
    ((await github({ do: 'agent_told', id })) as { prompts: string[] }).prompts;
  const prompt = promptBox(page);
  const waiting = page.getByRole('region', { name: 'Waiting messages' });
  await expect(page.getByText('Working').first()).toBeVisible();
  await prompt.fill('one');
  await prompt.press('Shift+Enter');
  await expect(prompt).toHaveValue('one\n');
  await prompt.fill('one');
  await prompt.press('Enter');
  if (hasTouch) {
    await expect(prompt).toHaveValue('one\n');
    expect(await told()).toEqual([withRules('Go')]);
    return;
  }
  await expect(waiting).toContainText('one');
  await expect(page.getByText(/^Ctrl\+Enter sends what waits now, which stops/)).toBeVisible();
  // Sending now never passes a message that already waits: both go in order.
  await prompt.fill('two');
  await expect(page.getByText(/^Enter queues it until the agent is done/)).toBeVisible();
  await prompt.press('Control+Enter');
  await expect.poll(told).toEqual([withRules('Go'), 'one', 'two']);
  await expect(waiting).toBeHidden();
  // With an empty box it sends what waits.
  await prompt.fill('later');
  await prompt.press('Enter');
  await expect(waiting).toContainText('later');
  await expect(prompt).toHaveValue('');
  await prompt.press('Control+Enter');
  await expect.poll(told).toEqual([withRules('Go'), 'one', 'two', 'later']);

  // Held down it sends once.
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  await expect(page.getByText(/^Enter sends\./)).toBeVisible();
  await prompt.fill('three');
  await prompt.focus();
  for (let count = 0; count < 6; count += 1) {
    await page.keyboard.down('Enter');
    await page.waitForTimeout(60);
  }
  await page.keyboard.up('Enter');
  await expect.poll(told).toEqual([withRules('Go'), 'one', 'two', 'later', 'three']);

  // The box grows, and then scrolls.
  const height = async () => (await prompt.boundingBox())?.height ?? 0;
  const low = await height();
  await prompt.fill('a\nb\nc');
  expect(await height()).toBeGreaterThan(low);
  await prompt.fill('line\n'.repeat(60));
  expect(await height()).toBeLessThan(300);
});

test('a command is found by typing, and what it opens is answered in the page', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const id = await startAgent(page, 'Go');
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });
  await github({
    do: 'agent_commands',
    added: [{ command: '/release-notes', does: 'Write the <b>notes</b>', from: 'project' }],
    opens: {
      '/theme': {
        text: 'Choose the text style',
        options: [
          { key: '1', label: 'Dark', detail: 'For dark rooms', isCurrent: true },
          { key: '2', label: 'Light', detail: null, isCurrent: false },
        ],
      },
    },
  });
  const prompt = promptBox(page);
  await prompt.fill('/rel');
  const list = page.getByRole('listbox', { name: 'Commands' });
  await expect(list.getByRole('option').first()).toContainText('/release-notes');
  await expect(list).toContainText('Write the <b>notes</b>');
  await expectAccessible(page);
  await prompt.press('Enter');
  await expect(prompt).toHaveValue('/release-notes ');
  await expect(list).toBeHidden();

  await prompt.fill('/theme');
  await prompt.press('Escape');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('region', { name: 'What it shows' })).toContainText(
    'Choose the text style',
  );
  await expect(page.getByRole('button', { name: /^Dark Now/ })).toBeVisible();
  await expectAccessible(page);
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('region', { name: 'What it shows' })).toBeHidden();
  await expect(prompt).toBeVisible();

  // One that ends the session is refused with the reason, and stays in the box.
  await prompt.fill('/exit');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Your text is still here.')).toBeVisible();
  await expect(page.getByText('only its terminal can show')).toHaveCount(0);
  await expect(prompt).toHaveValue('/exit');
  // So is one that is not finished, which the tool would complete to that.
  await prompt.fill('/exi');
  await prompt.press('Escape');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('The hub knows no command /exi');
  await expect(prompt).toHaveValue('/exi');
  expect(await github({ do: 'agent_told', id })).toMatchObject({
    prompts: [withRules('Go'), '/theme'],
  });
});

test('the mode and model of a session from elsewhere are shown and changed while it runs', async ({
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
    seen: { folder: '/home/sam/storefront', doing: 'Tidy the refunds' },
  });
  await github({
    do: 'agent_commands',
    opens: {
      '/model': {
        text: 'Select model',
        options: [
          { key: '1', label: 'Opus', detail: null, isCurrent: true },
          { key: '2', label: 'Haiku', detail: null, isCurrent: false },
        ],
      },
    },
  });
  await openSection(page, 'Agents');
  await page.getByRole('link', { name: 'Tidy the refunds' }).click();
  await page.getByRole('button', { name: /^Ask first/ }).click();
  const settings = page.getByRole('dialog', { name: 'Mode and model' });
  await expect(settings).toContainText('Now: Ask first, Opus.');
  await settings.getByLabel('What it may do').selectOption('plan');
  await settings.getByRole('button', { name: 'Change mode' }).click();
  await expect(settings).toContainText('Now: Only plan, Opus.');
  await expectAccessible(page);
  await settings.getByRole('button', { name: 'Choose another model' }).click();
  await expect(settings).toBeHidden();
  await expect(page.getByRole('button', { name: /^Haiku/ })).toBeVisible();
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: /^Haiku/ }).click();
  await expect(page.getByRole('button', { name: /Haiku$/ })).toBeVisible();
  // It was never started again.
  expect(await github({ do: 'agent_told', id: 't1' })).toMatchObject({ prompts: ['/model'] });
});

test('a script that edits files shows as their changes, with the command folded away', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  const id = await startAgent(page, 'Go');
  await github({ do: 'agent_says', id, items: [scriptEdit] });
  const changes = said(page).getByRole('region', { name: /^Changes in/ });
  await expect(changes).toContainText('+const timeout = 1;');
  await expect(changes).toContainText('−const timeout = 0;');
  await expect(changes).toContainText(
    'Also changed, but their lines were not kept with this step:',
  );
  await expect(changes).toContainText('data/refunds.bin');
  await expect(page.getByText('python3')).toHaveCount(0);
  await expectAccessible(page);
  await page.getByText('Command and result').click();
  await expect(page.getByRole('region', { name: 'Given' })).toContainText('python3');
  await changes.getByRole('button', { name: 'Show all 40 lines' }).click();
  await expect(page.getByText('const line39 = 39;')).toBeAttached();
  const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(width).toBeLessThanOrEqual(0);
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
  await promptBox(page).fill('Go on');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(said(page)).toContainText('Go on');
  expect(await github({ do: 'agent_told', id: 't1' })).toMatchObject({ prompts: ['Go on'] });

  // On a phone it takes the place of Send, so a press right after that does nothing.
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Stop', exact: true }).last().click();
  await expect(said(page)).toContainText('You stopped it here.');
  await openMenu(page);
  await expect(page.getByRole('menuitem', { name: 'Remove agent' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Stop agent' }).click();
  const stopping = page.getByRole('dialog', { name: 'Stop this agent?' });
  await expect(stopping).toContainText('The hub did not start it');
  await stopping.getByRole('button', { name: 'Stop agent' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Agents' })).toBeVisible();
  await expect(page.getByText('Tidy the refunds')).toBeHidden();
  await expect(page.getByText('Sort my notes')).toBeVisible();

  // One that ends by itself gives back what it never got.
  await page.getByRole('link', { name: 'Sort my notes' }).click();
  await github({ do: 'agent', id: 't2', seen: { activity: 'working' } });
  await promptBox(page).fill('And file them');
  await page.getByRole('button', { name: 'Queue', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Waiting messages' })).toContainText('And file');
  await github({ do: 'agent_ends', id: 't2' });
  const unsent = page.getByText('A session ended before these messages were sent');
  await expect(unsent).toBeVisible();
  await expect(page.getByRole('region', { name: 'the message' })).toHaveText('And file them');
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Back to agents' }).click();
  await expect(unsent).toBeVisible();
  await page.getByRole('button', { name: 'Remove: And file them' }).click();
  await expect(unsent).toBeHidden();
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

const scriptEdit: ConversationItem = {
  ...{ id: 'script', kind: 'step', title: 'Edit 3 files', state: 'done', cut: false },
  input: "python3 - <<'EOF'\nrewrite()\nEOF",
  output: 'rewritten',
  changes: [
    {
      ...{ path: 'src/refunds/timeout.ts', status: 'modified' },
      patch: '@@ -1,2 +1,2 @@\n-const timeout = 0;\n+const timeout = 1;\n export { timeout };',
    },
    {
      ...{ path: 'src/refunds/lines.ts', status: 'added' },
      patch: `@@ -0,0 +1,40 @@\n${Array.from({ length: 40 }, (_, at) => `+const line${at} = ${at};`).join('\n')}`,
    },
    { path: 'data/refunds.bin', status: 'modified', patch: null },
  ],
};

const diffOf = (path: string, before: string, after: string) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,3 +1,3 @@\n export async function refund(id: string) {\n-  ${before}\n+  ${after}\n }\n`;
