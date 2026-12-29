import { expect, type Page } from '@playwright/test';
import type { SessionDetails } from '../packages/contracts/src/index';
import { worldFile } from '../packages/testing/src/fakes/forge-world';
import { expectAccessible, openSection } from './app';
import { daysAgo, type Forge, setupProjectAndMachine, test } from './forges';

const said = (page: Page) => page.getByRole('region', { name: 'Conversation' });
const agentIn = (page: Page) => new URL(page.url()).pathname.split('/').at(-1) ?? '';
const agentPage = /\/agents\/[^/?]+(\?from=.+)?$/;

async function addChange(github: Forge): Promise<void> {
  const patch = '@@ -1 +1 @@\n-await sendRefund(id);\n+await retry(id);';
  await github({
    do: 'add',
    change: {
      repository: 'northwind/storefront',
      number: 1284,
      title: 'Retry failed refunds',
      files: [worldFile('src/retry.ts', patch)],
    },
    request: { at: daysAgo(1) },
  });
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

const sampleDetails: SessionDetails = {
  shells: [
    {
      id: 'sh-dev',
      command: 'bun run dev',
      description: 'Dev server',
      state: 'running',
      exitCode: null,
      startedAt: '2026-12-28T10:00:00.000Z',
      endedAt: null,
      durationMs: null,
      output: 'Booting...',
      hasLiveOutput: true,
      canStop: true,
    },
    {
      id: 'sh-test',
      command: 'bun test src/auth',
      description: 'Auth tests',
      state: 'failed',
      exitCode: 1,
      startedAt: '2026-12-28T10:00:00.000Z',
      endedAt: '2026-12-28T10:00:08.000Z',
      durationMs: 8000,
      output: '1 test failed',
      hasLiveOutput: false,
      canStop: false,
    },
  ],
  subagents: [
    {
      id: 'sub-explore',
      title: 'Inspect auth middleware',
      role: 'Explore',
      prompt: 'Find all auth routes and middleware',
      state: 'done',
      startedAt: '2026-12-28T10:00:00.000Z',
      endedAt: '2026-12-28T10:00:06.000Z',
      durationMs: 6000,
      stepCount: 3,
      recentSteps: ['Read src/auth.ts', 'Grep requireSession'],
      result: 'Found 3 protected routes.',
      hasConversation: true,
    },
  ],
  telemetry: {
    turnStartedAt: '2026-12-28T10:00:00.000Z',
    lastTurnMs: 14_500,
    model: 'claude-sonnet-4-6',
    tokens: { input: 4200, output: 850, cached: 12_000 },
    context: { used: 40_000, limit: 200_000 },
  },
};

test('shows background shells, subagents, and session telemetry, staying visible after turn ends', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await addChange(github);
  await setupProjectAndMachine({ github, call, connected });
  await page.reload();

  const id = await startAgent(page, 'Run the dev server and inspect auth');

  // Quiet session has no session details clutter before details arrive.
  await expect(page.getByRole('region', { name: 'Session details' })).toHaveCount(0);

  await github({ do: 'agent_details', id, details: sampleDetails });
  await github({
    do: 'agent_shell_output',
    id,
    shellId: 'sh-dev',
    output: 'Listening on http://localhost:3000\nReady in 240ms',
  });
  await github({
    do: 'agent_subagent',
    id,
    subagentId: 'sub-explore',
    items: [
      { id: 'p1', kind: 'prompt', text: 'Find all auth routes and middleware' },
      {
        id: 's1',
        kind: 'step',
        title: 'Read src/auth.ts',
        state: 'done',
        input: null,
        output: 'export function requireSession() {}',
        changes: [],
        cut: false,
      },
      { id: 'a1', kind: 'answer', text: 'Found 3 protected routes.' },
    ],
    telemetry: {
      turnStartedAt: null,
      lastTurnMs: 6000,
      model: 'claude-haiku-4-5',
      tokens: { input: 900, output: 180, cached: null },
      context: { used: 900, limit: 200_000 },
    },
  });

  // Transition agent to idle (turn ended) — details must stay visible!
  await github({ do: 'agent', id, seen: { activity: 'waiting' } });

  const detailsBar = page.getByRole('region', { name: 'Session details' });
  await expect(detailsBar).toBeVisible();
  await expect(detailsBar).toContainText('Last turn 14s');
  await expect(detailsBar).toContainText('Tokens 4.2k in · 850 out · 12.0k cached');
  await expect(detailsBar).toContainText('Context 40.0k / 200.0k (80% left)');

  // On phones, both drawers start collapsed so the conversation keeps the screen.
  const isPhone = (page.viewportSize()?.width ?? 0) < 640;
  const shellsToggle = detailsBar.getByRole('button', { name: /Background shells/ });
  const subagentsToggle = detailsBar.getByRole('button', { name: /Subagents/ });
  if (isPhone) {
    await expect(shellsToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(subagentsToggle).toHaveAttribute('aria-expanded', 'false');
    await shellsToggle.click();
    await expect(shellsToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(subagentsToggle).toHaveAttribute('aria-expanded', 'false');
  }

  // Background shells: command, status, exit code, live output
  const shellsList = detailsBar.getByRole('list', { name: 'Background shells' });
  await expect(shellsList).toContainText('bun run dev');
  await expect(shellsList).toContainText('Running');
  await expect(shellsList).toContainText('bun test src/auth');
  await expect(shellsList).toContainText('Exit 1');

  // Expand live output on running shell
  const devRow = shellsList.getByRole('listitem').filter({ hasText: 'bun run dev' });
  await devRow.getByRole('button', { name: 'Output' }).click();
  await expect(devRow).toContainText('Listening on http://localhost:3000');

  // Stop running shell with SY-10 confirmation (Cancel focused by default for destructive action)
  await devRow.getByRole('button', { name: 'Stop' }).click();
  const confirm = page.getByRole('dialog', { name: 'Stop this background shell?' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('bun run dev');
  await expect(confirm).toContainText('laptop');
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await confirm.getByRole('button', { name: 'Stop shell' }).click();
  await expect(confirm).toBeHidden();
  await expect(devRow).toContainText('Stopped');

  // Subagents: state, steps, inline details, and opening subagent conversation
  if (isPhone) {
    await subagentsToggle.click();
    await expect(subagentsToggle).toHaveAttribute('aria-expanded', 'true');
  }
  const subagentsList = detailsBar.getByRole('list', { name: 'Subagents' });
  const subRow = subagentsList.getByRole('listitem').filter({ hasText: 'Inspect auth middleware' });
  await expect(subRow).toContainText('Done');
  await expect(subRow).toContainText('3 steps');
  await subRow.getByRole('button', { name: 'Details' }).click();
  await expect(subRow).toContainText('Read src/auth.ts');
  await expect(subRow).toContainText('Found 3 protected routes.');

  await subRow.getByRole('button', { name: 'Open conversation' }).click();
  const subDialog = page.getByRole('dialog', { name: 'Inspect auth middleware' });
  await expect(subDialog).toBeVisible();
  await expect(subDialog).toContainText('Find all auth routes and middleware');
  await expect(subDialog).toContainText('Found 3 protected routes.');
  await expect(subDialog).toContainText('Tokens 900 in · 180 out');
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(subDialog).toBeHidden();

  await expectAccessible(page);
});
