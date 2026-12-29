import { expect, type Locator, type Page } from '@playwright/test';
import { worldFile } from '../packages/testing/src/fakes/forge-world';
import { expectAccessible, openSection } from './app';
import { daysAgo, openReviews, setupProjectAndMachine, test } from './forges';

/** Calls a tool of the hub as a terminal does, and gives the text that it answers. */
async function callTool(
  url: string,
  token: string,
  name: string,
  input: object,
  signal?: AbortSignal,
): Promise<string> {
  const response = await fetch(`${url}/mcp`, {
    method: 'POST',
    ...(signal && { signal }),
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      ...{ jsonrpc: '2.0', id: 1, method: 'tools/call' },
      params: { name, arguments: input },
    }),
  });
  // A stream of events, of which the last is the answer.
  const data = (await response.text()).trim().split('data: ').at(-1) ?? '';
  return JSON.parse(data).result.content[0].text;
}

const long = 'The old address is still used by two customers. '.repeat(12);
const panel = (page: Page) => page.getByRole('list', { name: 'Questions for you' });

/** Longer than a press must wait to be meant for what is shown. */
const settled = (page: Page) => page.waitForTimeout(700);

test('a question from a terminal is answered, also after a restart and in own words', async ({
  app: { page },
  hub,
  call,
  connected: { workspaceId },
}) => {
  const inside = `/api/w/${workspaceId}`;
  const { token } = await call('POST', `${inside}/mcp-connections`, { name: 'Laptop' });
  const ask = (question: string, choices: string[] = []) =>
    callTool(hub.url, token, 'ask_user', { question, choices });
  const text = `Remove it? <b>See</b> https://evil.example\n\n${long}`;
  const first = ask(text, ['Keep the old address', 'Remove it']);

  await expect(page.getByText('Asks you')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Laptop', exact: true }).click();
  await expect(panel(page)).toContainText('<b>See</b> https://evil.example');
  await expect(panel(page).getByRole('link')).toHaveCount(0);
  await expectAccessible(page);
  await settled(page);
  await panel(page).getByRole('button', { name: 'Remove it' }).click();
  expect(JSON.parse(await first)).toMatchObject({ state: 'answered', answer: 'Remove it' });
  await expect(panel(page)).toBeHidden();

  const broken = ask('Which name?').catch(() => 'broken');
  await page.getByLabel('Your answer').fill('Half an ans');
  await hub.stop();
  expect(await broken).toBe('broken');
  await settled(page);
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(panel(page).getByRole('alert')).toBeVisible();
  await hub.restart();
  await page.reload();
  await expect(page.getByLabel('Your answer')).toHaveValue('Half an ans');
  await page.getByLabel('Your answer').fill('  ');
  await settled(page);
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByText('Write an answer.')).toBeVisible();
  await page.getByLabel('Your answer').fill('Call it "retry"');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(panel(page)).toBeHidden();
  const [answered] = JSON.parse(await callTool(hub.url, token, 'read_answer', {})).questions;
  expect(answered).toMatchObject({ question: 'Which name?', answer: 'Call it "retry"' });

  const third = ask('Go on?', ['Yes']);
  await expect(panel(page)).toContainText('Go on?');
  await settled(page);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  expect(JSON.parse(await third)).toMatchObject({ state: 'dismissed', answer: null });
});

/** Gives its token too, which the hub otherwise keeps to itself. */
async function startAgent(
  { github, call, connected }: Parameters<typeof setupProjectAndMachine>[0],
  prompt: string,
) {
  const change = { repository: 'northwind/storefront', number: 1284, title: 'Retry refunds' };
  await github({ do: 'add', change, request: { at: daysAgo(1) } });
  const { projectId, machineId } = await setupProjectAndMachine({ github, call, connected });
  const { id = '' } = await call('POST', `/api/w/${connected.workspaceId}/agents`, {
    source: { kind: 'project', projectId },
    ...{ projectId, machineId, worktree: false, tool: 'claude', model: null },
    ...{ permissions: 'manual', prompt },
  });
  let token = '';
  await expect(async () => {
    const { launch } = (await github({ do: 'agent_told', id })) as {
      launch: { hubTools: { token: string } };
    };
    token = launch.hubTools.token;
  }).toPass();
  return { id, token };
}

test("an agent's question shows on its page, and the agent is told the answer", async ({
  app: { page },
  hub,
  github,
  call,
  connected,
}) => {
  const agent = await startAgent({ github, call, connected }, 'Fix the refunds');
  const { token } = agent;
  await openSection(page, 'Agents');
  await page.getByRole('link', { name: 'Fix the refunds' }).click();
  const input = { question: 'Which table?', choices: ['refunds', 'payments'] };
  const asked = callTool(hub.url, token, 'ask_user', input);
  const button = page.getByRole('button', { name: 'payments' });
  await expect(button).toBeVisible();
  await expectAccessible(page);
  await settled(page);
  await page.getByRole('button', { name: 'Other answer' }).click();
  await page.getByLabel('Your answer').fill('Both of them');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Send answer' }).click();
  expect(JSON.parse(await asked)).toMatchObject({ state: 'answered', answer: 'Both of them' });
  await expect(button).toBeHidden();

  // Interrupting it ends the call, and not the question.
  const leaving = new AbortController();
  const left = callTool(hub.url, token, 'ask_user', input, leaving.signal).catch(() => 'left');
  await expect(button).toBeVisible();
  await expect(page.getByText('does not wait for it now')).toBeHidden();
  leaving.abort();
  expect(await left).toBe('left');
  await expect(page.getByText('does not wait for it now')).toBeVisible();
  await expectAccessible(page);

  const last = callTool(hub.url, token, 'ask_user', input);
  await expect(page.getByText('does not wait for it now')).toBeHidden();
  await github({ do: 'agent_ends', id: agent.id });
  expect(JSON.parse(await last)).toMatchObject({ state: 'ended', answer: null });
  await expect(button).toBeHidden();
});

test('nothing covers the answers to a long question, however low the window is', async ({
  app: { page },
  hub,
  github,
  call,
  connected,
}) => {
  test.setTimeout(60_000);
  const { token, id } = await startAgent({ github, call, connected }, `Fix ${long}`);
  await page.goto(`/w/${connected.workspaceId}/agents/${id}`);
  const width = page.viewportSize()?.width ?? 0;
  const sizes = width < 1024 ? [844] : [900, 760, 600];
  const question = `${long}\n\n`.repeat(3);
  const choices = [1, 2, 3, 4].map((number) => `${number} ${long.slice(0, 190)}`);
  const ask = (input: object) => callTool(hub.url, token, 'ask_user', input);
  const composer = page.getByLabel('Prompt');
  for (const height of sizes) {
    await page.setViewportSize({ width, height });
    for (const input of [
      { question: 'Which table?', choices: ['refunds', 'payments'] },
      { question, choices },
    ]) {
      const picked = ask(input);
      const last = page.getByRole('button', { name: input.choices.at(-1) ?? '' });
      await expect(last).toBeVisible();
      await expectNoOverlap(page, composer);
      await settled(page);
      await last.click();
      expect(JSON.parse(await picked)).toMatchObject({ answer: input.choices.at(-1)?.trim() });

      const written = ask(input);
      await page.getByRole('button', { name: 'Other answer' }).click();
      await page.getByLabel('Your answer').fill('Neither');
      await expectNoOverlap(page, composer);
      await expectAccessible(page);
      await settled(page);
      await page.getByRole('button', { name: 'Send answer' }).click();
      expect(JSON.parse(await written)).toMatchObject({ answer: 'Neither' });

      const dropped = ask(input);
      await expect(last).toBeVisible();
      await settled(page);
      await page.getByRole('button', { name: 'Dismiss' }).click();
      expect(JSON.parse(await dropped)).toMatchObject({ state: 'dismissed' });
    }
  }
});

/** The question ends above the message box, wherever it is scrolled to. */
async function expectNoOverlap(page: Page, composer: Locator) {
  if ((page.viewportSize()?.width ?? 0) < 640) return;
  const box = await composer.boundingBox();
  const controls = page.getByRole('region', { name: /^What .+ asks$/ }).locator('../..');
  const question = await controls.boundingBox();
  if (!box || !question) throw new Error('The question or the message box is not there');
  expect(question.y + question.height).toBeLessThanOrEqual(box.y);
  expect(question.height).toBeGreaterThan(100);
  await expect(page.getByRole('button', { name: 'Dismiss' })).toBeInViewport({ ratio: 1 });
}

test('a terminal says that a finding is fixed, and the user accepts it or sends it back', async ({
  app: { page },
  hub,
  github,
  call,
  connected: { workspaceId },
}) => {
  const patch = '@@ -1 +1 @@\n-await sendRefund(id);\n+await retry(id);';
  await github({
    do: 'add',
    change: {
      ...{ repository: 'northwind/storefront', number: 1284, title: 'Retry refunds' },
      ...{ sourceBranch: 'fix/refunds', files: [worldFile('src/retry.ts', patch)] },
    },
    request: { at: daysAgo(1) },
  });
  await openReviews(page);
  await page.getByRole('link', { name: 'Retry refunds' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Retry refunds' })).toBeVisible();
  const text = 'A retry can refund twice.';
  await github({ do: 'find', number: 1284, findings: [{ text }] });
  await page.reload();
  const { token } = await call('POST', `/api/w/${workspaceId}/mcp-connections`, { name: 'Laptop' });
  const run = (name: string, input: object) => callTool(hub.url, token, name, input);
  const wanted = { repository: 'northwind/storefront', branch: 'fix/refunds' };
  const findingId = /"findingId":\s*"([^"]+)"/.exec(await run('list_findings_to_fix', wanted))?.[1];
  const note = `Checks for a finished refund first. ${long}`;

  await page.getByRole('button', { name: text }).first().click();
  await expect(page.getByText('Laptop says that this is fixed')).toBeHidden();
  await run('mark_finding_fixed', { findingId, note });
  // Without loading the page again.
  const fix = page.getByRole('region', { name: 'Its fix' }).first();
  await expect(fix).toContainText('Checks for a finished refund first.');
  await expectAccessible(page);
  await fix.getByRole('button', { name: 'Not fixed yet' }).click();
  await expect(fix).toContainText('You said that Laptop did not fix this');
  expect(await run('list_findings_to_fix', wanted)).toContain('rejected');

  await run('mark_finding_fixed', { findingId, note: 'Now it does.' });
  await fix.getByRole('button', { name: 'Close as fixed' }).click();
  const bar = page.getByRole('region', { name: 'Review', exact: true });
  await expect(bar).toContainText('0 accepted, 0 dismissed, 1 fixed, 0 undecided');
  expect(await run('mark_finding_fixed', { findingId, note })).toContain('already closed');

  // A later review finds it again.
  await github({ do: 'find', number: 1284, findings: [{ text }] });
  await page.reload();
  await expect(bar).toContainText('0 accepted, 0 dismissed, 1 undecided');
  await page.getByRole('button', { name: text }).first().click();
  await expect(fix).toContainText('Found again after you accepted its fix, by Laptop');
  await expect(fix).toContainText('Now it does.');
  await expectAccessible(page);

  // Accepted for posting, and then said to be fixed: both show, also where it is posted.
  await page.getByRole('button', { name: 'Accept', exact: true }).first().click();
  await run('mark_finding_fixed', { findingId, note: 'This time it does.' });
  const finding = page.getByRole('button', { name: text }).first();
  await expect(finding).toContainText('Accepted');
  await expect(finding).toContainText('Fixed, please check');
  await bar.getByRole('link', { name: 'Review and submit' }).click();
  await expect(page.getByText('Laptop says that this is fixed')).toBeVisible();
  await expectAccessible(page);
});
