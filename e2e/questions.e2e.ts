import { expect, type Page } from '@playwright/test';
import { worldFile } from '../packages/testing/src/fakes/forge-world';
import { expectAccessible, openSection } from './app';
import { daysAgo, openReviews, setupProjectAndMachine, test } from './forges';

/** Calls a tool of the hub as a terminal does, and gives the text that it answers. */
async function callTool(url: string, token: string, name: string, input: object): Promise<string> {
  const response = await fetch(`${url}/mcp`, {
    method: 'POST',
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

test("an agent's question shows on its page, and the agent is told the answer", async ({
  app: { page },
  hub,
  github,
  call,
  connected,
}) => {
  const change = { repository: 'northwind/storefront', number: 1284, title: 'Retry refunds' };
  await github({ do: 'add', change, request: { at: daysAgo(1) } });
  const { projectId, machineId } = await setupProjectAndMachine({ github, call, connected });
  const agent = await call('POST', `/api/w/${connected.workspaceId}/agents`, {
    source: { kind: 'project', projectId },
    ...{ projectId, machineId, worktree: false, tool: 'claude', model: null },
    ...{ permissions: 'manual', prompt: 'Fix the refunds' },
  });
  let token = '';
  await expect(async () => {
    const { launch } = (await github({ do: 'agent_told', id: agent.id })) as {
      launch: { hubTools: { token: string } };
    };
    token = launch.hubTools.token;
  }).toPass();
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

  const last = callTool(hub.url, token, 'ask_user', input);
  await expect(button).toBeVisible();
  await github({ do: 'agent_ends', id: agent.id });
  expect(JSON.parse(await last)).toMatchObject({ state: 'ended', answer: null });
  await expect(button).toBeHidden();
});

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
  await fix.getByRole('button', { name: 'It is fixed' }).click();
  await expect(page.getByRole('region', { name: 'Review', exact: true })).toContainText(
    '0 accepted, 0 dismissed, 1 fixed, 0 undecided',
  );
  expect(await run('mark_finding_fixed', { findingId, note })).toContain('already closed');
});
