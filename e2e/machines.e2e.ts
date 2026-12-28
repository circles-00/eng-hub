import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test as appTest, expectAccessible, openSection } from './app';
import type { Command } from './machines-hub';

type Act = (command: Command) => Promise<unknown>;

const test = appTest.extend<{ act: Act }>({
  script: fileURLToPath(new URL('./machines-hub.ts', import.meta.url)),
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

const machine = 'work-laptop';
const workspaceOf = (page: Page) => new URL(page.url()).pathname.split('/')[2] ?? '';

/** As a user does: the command from the page is run on the machine, then the machine is added. */
async function addLaptop(page: Page, act: Act) {
  await openSection(page, 'Machines');
  await page.getByRole('link', { name: 'Add machine' }).click();
  const script = await page.getByRole('region', { name: 'the setup command' }).innerText();
  expect(await act({ do: 'run', machine, text: script })).toContain('Added');
  await page.getByRole('button', { name: `Add ${machine}` }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText(String(await act({ do: 'fingerprint', machine })))).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'It matches, add machine' }).click();
  await expect(page.getByRole('heading', { level: 1, name: machine })).toBeVisible();
}

test('a new machine is prepared, confirmed, added and checked', async ({ app: { page }, act }) => {
  await openSection(page, 'Machines');
  await expect(page.getByText('No machines yet')).toBeVisible();
  await addLaptop(page, act);

  // Checked by itself, with a fix for what is missing.
  const parts = page.getByRole('list', { name: 'What agents need on this machine' });
  await expect(parts.getByRole('listitem').filter({ hasText: 'SSH' })).toContainText('Ready');
  const claude = parts.getByRole('listitem').filter({ hasText: 'Claude' });
  await expect(claude).toContainText('Not installed');
  await expect(claude.getByRole('region')).toContainText('claude.ai/install.sh');
  await expectAccessible(page);

  await act({
    do: 'write',
    machine,
    path: '.local/bin/claude',
    text: '#!/bin/sh\n[ "$1" = --version ] && echo "2.1.0 (Claude Code)"\n',
  });
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(claude).toContainText('Version 2.1.0');
  await expect(claude).toContainText('Not signed in');

  await act({ do: 'write', machine, path: '.claude/.credentials.json', text: '{}' });
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(claude).toContainText('Ready');
});

test('a machine on the local network is added by address, and followed', async ({
  app: { page },
  act,
}) => {
  test.setTimeout(90_000);
  await act({ do: 'tailscale', state: 'missing' });
  await openSection(page, 'Machines');
  await expect(page.getByText('Tailscale is not installed where the hub runs')).toBeVisible();
  await page.getByRole('button', { name: 'Look on the local network' }).click();
  await expect(page.getByRole('link', { name: 'Add spare.local' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Add spare.local' }).click();

  // The device is chosen already. Closing that shows the page with the command.
  const asked = page.getByRole('dialog', { name: 'Add spare.local' });
  await expect(asked.getByLabel('User name on that machine')).toBeVisible();
  await expectAccessible(page);
  await asked.getByRole('button', { name: 'Cancel' }).click();
  await expect(asked).toBeHidden();
  await expect(page).toHaveURL(/\/machines\/add$/);

  const script = await page.getByRole('region', { name: 'the setup command' }).innerText();
  await act({ do: 'run', machine: 'spare', text: script });
  await page.getByLabel('Name or address').fill('-oProxyCommand=id');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Enter a name such as laptop.local')).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel('Name or address').fill('127.0.1.4');
  await page.getByRole('button', { name: 'Continue' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add 127.0.1.4' });
  await dialog.getByRole('button', { name: 'Continue' }).click();
  const fingerprint = await act({ do: 'fingerprint', machine: 'spare' });
  await expect(dialog.getByText(String(fingerprint))).toBeVisible();
  await dialog.getByRole('button', { name: 'It matches, add machine' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'spare.local' })).toBeVisible();
  const parts = page.getByRole('list', { name: 'What agents need on this machine' });
  const ssh = parts.getByRole('listitem').filter({ hasText: 'SSH' });
  await expect(ssh).toContainText('Ready');
  await act({ do: 'move', machine: 'spare', address: '127.0.1.9' });
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByText('Checked just now')).toBeVisible();
  await expect(ssh).toContainText('Ready');
  await openSection(page, 'Machines');
  const row = page.getByRole('list', { name: 'Machines' }).getByRole('listitem');
  await expect(row).toContainText('Online', { timeout: 30_000 });
});

test('a machine that sleeps and wakes shows without reloading', async ({ app: { page }, act }) => {
  test.setTimeout(90_000);
  await addLaptop(page, act);
  await openSection(page, 'Machines');
  const row = page.getByRole('listitem').filter({ hasText: machine });
  await expect(row).toContainText('Online', { timeout: 30_000 });
  await act({ do: 'sleep', machine });
  await expect(row).toContainText('Offline', { timeout: 30_000 });
  await openSection(page, 'Audit log');
  await expect(page.getByText('Added a machine')).toBeVisible();
  await openSection(page, 'Machines');
  await act({ do: 'wake', machine });
  await expect(row).toContainText('Online', { timeout: 30_000 });
});

test('another identity is refused until it is confirmed', async ({ app: { page }, act }) => {
  await addLaptop(page, act);
  await act({ do: 'reinstall', machine });
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(page.getByText('another identity than the one you confirmed')).toBeVisible();

  await page.getByRole('button', { name: 'Compare with the machine' }).click();
  const dialog = page.getByRole('dialog', { name: `${machine} shows another identity` });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Trust the new one' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(String(await act({ do: 'fingerprint', machine })))).toBeVisible();

  await page.getByRole('button', { name: 'Remove machine' }).click();
  const removing = page.getByRole('dialog', { name: `Remove ${machine} from Acme?` });
  await removing.getByRole('button', { name: 'Remove machine' }).click();
  await expect(page.getByText('No machines yet')).toBeVisible();
});

test('rules and skills are written, kept while typing, and sent to a machine', async ({
  app: { page },
  act,
}) => {
  const id = workspaceOf(page);
  await act({
    do: 'write',
    machine,
    path: '.claude/skills/review/SKILL.md',
    text: '---\nname: review\ndescription: Reviews a change\n---\n\nLook twice.\n',
  });
  await addLaptop(page, act);
  await openSection(page, 'Rules and skills');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Name').fill('code-style');
  await page.getByLabel('The rule').fill('Write short functions.');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Create and edit' }).click();

  const editor = page.getByRole('textbox', { name: 'code-style.md' });
  await editor.fill('Write short functions with clear names.');
  await page.reload();
  await expect(editor).toHaveValue('Write short functions with clear names.');
  await page.getByRole('button', { name: 'Save file' }).click();
  await expect(page.getByText('Saved just now')).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('link', { name: 'Back to rules and skills' }).click();
  await page.getByRole('tab', { name: 'Shared' }).click();
  await page.getByRole('button', { name: 'Copy from a machine' }).click();
  await page.getByRole('button', { name: 'Find skills' }).click();
  await page.getByRole('button', { name: 'Copy review' }).click();
  await expect(page.getByText('Copied')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Close' }).first().click();
  await page.getByRole('switch', { name: 'Use review' }).click();
  await expect(page.getByRole('switch', { name: 'Use review' })).toBeChecked();
  await expectAccessible(page);

  await openSection(page, 'Machines');
  await page.getByRole('link', { name: machine }).click();
  await page.getByRole('button', { name: 'Send rules and skills' }).click();
  await expect(page.getByText('Up to date, sent just now')).toBeVisible();
  const folder = `.local/share/eng-system/${id}/library`;
  expect(await act({ do: 'read', machine, path: `${folder}/rules.md` })).toContain('clear names');
  expect(await act({ do: 'read', machine, path: `${folder}/skills/review/SKILL.md` })).toContain(
    'Look twice.',
  );
});

test('repositories on a machine are found, and set as the folder of a project', async ({
  app: { page },
  act,
}) => {
  await act({ do: 'project', workspaceId: workspaceOf(page), repository: 'acme/web' });
  await act({
    do: 'run',
    machine,
    text: 'git init -q "$HOME/code/web" && git -C "$HOME/code/web" remote add origin git@github.com:acme/web.git && git init -q "$HOME/code/notes"',
  });
  await addLaptop(page, act);
  await page.getByLabel('Find repositories under a folder').fill('~/code');
  await page.getByRole('button', { name: 'Find repositories' }).click();
  const found = page.getByRole('list', { name: 'Repositories under ~/code' });
  await expect(found.getByRole('listitem').filter({ hasText: 'acme/web' })).toContainText(
    'No connection to github.com',
  );
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Set folder of acme/web' }).click();
  await page.getByLabel('Folder', { exact: true }).fill('~/code');
  await page.getByRole('button', { name: 'Save folder' }).click();
  await expect(page.getByText('No Git repository is at ~/code')).toBeVisible();
  await page.getByLabel('Folder', { exact: true }).fill('~/code/web');
  await page.getByRole('button', { name: 'Save folder' }).click();
  await expect(page.getByRole('button', { name: 'Forget folder of acme/web' })).toBeVisible();
});
