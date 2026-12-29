import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect } from '@playwright/test';
import { samplePatch, worldFile } from '../packages/testing/src/fakes/forge-world';
import { fakeFingerprint } from '../packages/testing/src/fakes/machines';
import { expectAccessible, openSection, openSettingsPage } from './app';
import { test } from './forges';

function startLocalIcsServer(
  icsBody: string,
): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server: Server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' });
      res.end(icsBody);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}/outlook.ics`,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

test('collapsible navigation, tabbed agent settings, Fix with an agent CTA, tool usage, Outlook calendar on Today, PR feedback, and zero review horizontal scroll', async ({
  app: { page },
  github,
  connected,
  call,
}) => {
  const inside = `/api/w/${connected.workspaceId}`;
  const machine = await call('POST', `${inside}/machines`, {
    device: 'laptop',
    login: { user: 'sam', fingerprint: fakeFingerprint('laptop') },
  });

  // Simulate an outdated Codex tool and keyring-only Antigravity on laptop so "Fix with an agent" CTA appears.
  await github({
    do: 'review_tools',
    machine: 'laptop',
    found: [
      {
        tool: 'claude',
        path: '/usr/local/bin/claude',
        version: '2.1.358',
        signedIn: true,
        canReview: true,
        problem: null,
      },
      {
        tool: 'codex',
        path: '/usr/local/bin/codex',
        version: '0.172.0',
        signedIn: true,
        canReview: false,
        problem: 'Reviews need Codex 0.179.0 or newer. Run codex update on laptop.',
      },
      {
        tool: 'agy',
        path: '/usr/local/bin/agy',
        version: '1.6.5',
        signedIn: true,
        canReview: false,
        problem:
          'Antigravity is signed in through the system keyring on laptop (ready for agents). For sandboxed AI reviews, store a file sign-in once with: DBUS_SESSION_BUS_ADDRESS= agy login',
      },
    ],
  });
  await call('POST', `${inside}/machines/${machine.id}/review-tools`);

  // 1. Desktop collapsible sidebar groups & Settings sub-navigation
  const viewport = page.viewportSize();
  const isDesktop = (viewport?.width ?? 0) >= 1024;
  if (isDesktop) {
    const setupToggle = page.getByRole('button', { name: 'Setup', exact: true });
    await expect(setupToggle).toHaveAttribute('aria-expanded', 'true');
    await setupToggle.click();
    await expect(setupToggle).toHaveAttribute('aria-expanded', 'false');
    await setupToggle.click();
    await expect(setupToggle).toHaveAttribute('aria-expanded', 'true');
  }

  // 2. Machine page shows "Agents ready · Keyring sign-in" and "Fix with an agent" CTA that opens pre-filled agent dialog
  await page.goto(`/w/${connected.workspaceId}/machines/${machine.id}`);
  await expect(page.getByText('Agents ready · Keyring sign-in')).toBeVisible();
  const fixCodexBtn = page.getByRole('button', { name: 'Fix with an agent: Codex on laptop' });
  await expect(fixCodexBtn).toBeVisible();
  await fixCodexBtn.click();
  const fixDialog = page.getByRole('dialog', { name: 'Fix Codex on laptop' });
  await expect(fixDialog.getByLabel('Directory')).toHaveValue('~');
  await expect(fixDialog.getByLabel('Prompt')).toHaveValue(/Reviews need Codex 0\.179\.0 or newer/);
  await expectAccessible(page);
  await page.keyboard.press('Escape');

  // 3. Configure Agent Settings with per-agent Tabs, default Directory, PR policy, and default model
  await openSection(page, 'Settings');
  await openSettingsPage(page, 'Agent defaults', 'Agent settings');
  await expect(page.getByLabel('Default starting place')).toHaveValue('directory');
  await page.getByLabel('Default directory').fill('~/CodingProjects/cogniveil');
  await page.getByLabel('Commits and pull requests in Work mode').selectOption('pr_on_approve');

  // Switch to Antigravity tab and configure default model and permissions
  await page.getByRole('tab', { name: /Antigravity/ }).click();
  await page.getByRole('combobox', { name: 'Model' }).selectOption('gemini-3-pro');
  await page.getByLabel('What it may do').selectOption('acceptEdits');
  await page.getByRole('button', { name: 'Set as default tool' }).click();
  await page.getByRole('button', { name: 'Save agent settings' }).click();
  await expect(page.getByText('Agent settings saved')).toBeVisible();
  await expectAccessible(page);

  // 4. Tool Usage settings page scans, caches, and renders quota progress bars
  await openSettingsPage(page, 'Tool usage');
  await page.getByRole('button', { name: 'Refresh usage' }).click();
  await expect(page.getByText('Google AI Pro')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Antigravity Gemini Pro' })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Codex 5-hour window' })).toBeVisible();
  await expectAccessible(page);

  // 5. Connect an Outlook ICS calendar feed under Integrations
  const now = new Date();
  const inTwentyMins = new Date(now.getTime() + 20 * 60_000);
  const inFiftyMins = new Date(now.getTime() + 50 * 60_000);
  const toIcsUtc = (d: Date) =>
    d
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}Z$/, 'Z');
  const icsServer = await startLocalIcsServer(
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:outlook-sync-1',
      'SUMMARY:Cogniveil Product Sync',
      `DTSTART:${toIcsUtc(inTwentyMins)}`,
      `DTEND:${toIcsUtc(inFiftyMins)}`,
      'DESCRIPTION:https://teams.microsoft.com/l/meetup-join/19%3ameeting_cog/0',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'),
  );

  try {
    await openSettingsPage(page, 'Integrations');
    await page.getByRole('button', { name: 'Connect calendar' }).click();
    const calDialog = page.getByRole('dialog', { name: 'Connect a calendar' });
    await calDialog.getByLabel('Label').fill('Work Outlook');
    await calDialog.getByLabel('Calendar ICS or feed URL').fill(icsServer.url);
    await calDialog.getByRole('button', { name: 'Connect calendar' }).click();
    await expect(calDialog).toBeHidden();
    await expect(page.getByText('Work Outlook')).toBeVisible();
    await expect(page.getByText('Synced', { exact: true })).toBeVisible();

    // The address is never shown again, but it can be replaced, as an imported calendar needs.
    await page.getByRole('button', { name: 'Edit Work Outlook' }).click();
    const editDialog = page.getByRole('dialog', { name: 'Edit Work Outlook' });
    const address = editDialog.getByLabel('New calendar ICS or feed URL (optional)');
    await expect(address).toHaveValue('');
    await address.fill('http://127.0.0.1:1/gone.ics');
    await editDialog.getByRole('button', { name: 'Save calendar' }).click();
    await expect(editDialog).toBeHidden();
    await expect(page.getByText('Sync failed')).toBeVisible();
    await page.getByRole('button', { name: 'Edit Work Outlook' }).click();
    await address.fill(icsServer.url);
    await editDialog.getByRole('button', { name: 'Save calendar' }).click();
    await expect(editDialog).toBeHidden();
    await expect(page.getByText('Synced', { exact: true })).toBeVisible();
    await expectAccessible(page);

    // 6. Seed a Ticket (COG-2570) and verify Start Agent defaults to Directory, saved model/permissions, and Work vs Analyse & plan prompts
    await github({
      do: 'ticket',
      ticket: {
        key: 'COG-2570',
        title: 'Harden role-based export guard',
        description: 'Only workspace owners may export full compliance reports.',
        comments: [{ author: 'Ana', body: 'Check multi-site sessions too.' }],
      },
    });
    // Start an agent from Agents page to test saved defaults + Directory vs Project switch
    await openSection(page, 'Agents');
    await page.getByRole('button', { name: 'Start agent' }).click();
    const startDlg = page.getByRole('dialog', { name: 'Start an agent' });
    await expect(startDlg.getByLabel('Start under')).toHaveValue('directory');
    await expect(startDlg.getByLabel('Directory')).toHaveValue('~/CodingProjects/cogniveil');
    await expect(startDlg.getByLabel('Tool')).toHaveValue('agy');
    await expect(startDlg.getByLabel('Model')).toHaveValue('gemini-3-pro');
    await expect(startDlg.getByLabel('What it may do')).toHaveValue('acceptEdits');
    // Switching Working mode to Analyse & plan automatically selects Plan only permissions
    await startDlg.getByLabel('Working mode').selectOption('plan');
    await expect(startDlg.getByLabel('What it may do')).toHaveValue('plan');
    await page.keyboard.press('Escape');

    // 7. Seed a PR authored by the user (`sam`) with a reviewer comment & conflict, then verify Today shows Schedule + PR feedback + Review page has zero horizontal scroll!
    const longTableComment = [
      'Please check this dependency audit table before merging:',
      '',
      '| Severity | Package | Recommendation |',
      '| --- | --- | --- |',
      '| High | jsonwebtoken | Upgrade to 9.0.2 and verify token expiry leeway across microservices |',
    ].join('\n');
    await github({
      do: 'add',
      change: {
        repository: 'northwind/storefront',
        number: 306,
        title: 'chore(deps): bump production-minor-patch group across 1 directory',
        author: 'sam',
        conflicts: true,
        files: [worldFile('package.json', samplePatch)],
      },
      notes: [
        {
          place: { kind: 'change' },
          author: 'ana-reviewer',
          body: longTableComment,
        },
      ],
    });
    await call('POST', `${inside}/projects`, {
      connectionId: connected.github,
      repository: 'northwind/storefront',
    });

    // Nothing has asked for the change or opened it. Refresh alone finds what the reviewer said.
    await openSection(page, 'Today');
    await expect(page.getByRole('list', { name: 'Schedule' })).toContainText(
      'Cogniveil Product Sync',
    );
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByRole('link', { name: /Join meeting/ })).toBeVisible();
    const needsYou = page.getByRole('list', { name: 'Needs you' });
    const change = needsYou
      .getByRole('listitem')
      .filter({ hasText: 'chore(deps): bump production-minor-patch group' });
    await expect(change).toContainText('1 unresolved comment');
    await expect(change).toContainText('ana-reviewer');
    await expect(change.getByRole('button', { name: 'Fix conflicts' })).toBeVisible();
    await expect(page.getByText('You are clear')).toBeHidden();
    await expectAccessible(page);

    // 8. Open the Review page and verify ZERO horizontal scroll on the center diff/overview scroller!
    await page.getByRole('link', { name: /^chore\(deps\)/ }).click();
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: /chore\(deps\): bump production-minor-patch group/,
      }),
    ).toBeVisible();
    const scroller = page.getByRole('region', { name: 'Changes' });
    if (await scroller.isVisible()) {
      const overflow = await scroller.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    }
    await expectAccessible(page);
  } finally {
    await icsServer.close();
  }
});

test('each settings page has one link, which is in sight, and an imported calendar works again', async ({
  app: { page },
  call,
}, testInfo) => {
  const ics = await startLocalIcsServer('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR');
  try {
    const here = `/api/w/${new URL(page.url()).pathname.split('/')[2]}`;
    const calendar = { provider: 'outlook', label: 'Meetings', url: ics.url };
    await call('POST', `${here}/calendars`, calendar);
    const bundle = await call('GET', `${here}/export`);
    expect(JSON.stringify(bundle)).not.toContain(ics.url);
    const { id } = await call('POST', '/api/workspaces/import', { bundle, name: 'Copy' });
    await page.goto(`/w/${id}/settings`);

    const names = ['General', 'Agent defaults', 'AI reviews', 'Tool usage', 'Integrations'];
    const titles = ['Settings', 'Agent settings', 'AI review settings', 'Tool usage'];
    for (const [index, name] of names.entries()) {
      await openSettingsPage(page, name, titles[index]);
      await page.waitForLoadState('networkidle');
      for (const each of names) {
        await expect(page.getByRole('link', { name: each, exact: true })).toHaveCount(1);
      }
      await expect(page.getByRole('link', { name, exact: true })).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath(`${index}.png`), fullPage: true });
    }

    await page.reload();
    await expect(page.getByRole('link', { name: 'Integrations' })).toBeInViewport({ ratio: 1 });

    const row = page.getByRole('list', { name: 'Connected calendars' }).getByRole('listitem');
    await page.getByRole('button', { name: 'Sync calendars' }).click();
    await expect(row).toContainText('Its address is not known here. Enter the address again.');
    await page.screenshot({ path: testInfo.outputPath('imported.png'), fullPage: true });
    await page.getByRole('button', { name: 'Edit Meetings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit Meetings' });
    await dialog.getByLabel('New calendar ICS or feed URL (optional)').fill(ics.url);
    await dialog.getByRole('button', { name: 'Save calendar' }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText('Synced');
    await page.reload();
    await expect(row).toContainText('Synced');
  } finally {
    await ics.close();
  }
});
