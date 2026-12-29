import { expect, type Page } from '@playwright/test';
import { expectAccessible, openSection } from './app';
import { type Forge, test } from './forges';

type Call = (method: string, path: string, body?: unknown) => Promise<{ id: string }>;

const repository = 'northwind/storefront';

/** A project in a workspace with a rule, a skill of two files, and a shared agent profile. */
async function addLibrary(call: Call, github: Forge, connected: Record<string, string>) {
  await github({ do: 'add', change: { repository, number: 1 } });
  const inside = `/api/w/${connected.workspaceId}`;
  const connectionId = connected.github;
  const project = await call('POST', `${inside}/projects`, { connectionId, repository });
  const rule = { kind: 'rule', name: 'code-style', description: 'Write short functions.' };
  await call('POST', `${inside}/library`, rule);
  const about = 'How to release the storefront';
  const skill = { kind: 'skill', name: 'release', description: about };
  await call('POST', `${inside}/library`, skill);
  const profile = { kind: 'agent', name: 'tester', description: 'Writes the tests' };
  const shared = await call('POST', '/api/shared-library', profile);
  await call('PUT', `${inside}/shared-library`, { itemId: shared.id, on: true });
  return { projectId: project.id, inside };
}

const row = (page: Page, name: string) =>
  page
    .getByRole('main')
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name, exact: true }) })
    .last();

test('a project changes what it needs to, follows the rest, and goes back', async ({
  app: { page },
  call,
  github,
  connected,
}) => {
  await addLibrary(call, github, connected);
  await openSection(page, 'Projects');
  await expectAccessible(page);
  await page.getByRole('link', { name: repository }).click();
  await expect(page.getByRole('heading', { level: 1, name: repository })).toBeVisible();
  const changed = page.getByRole('list', { name: 'Changed for this project' });
  const inherited = page.getByRole('list', { name: 'From the workspace' });
  await expect(page.getByText('Nothing is changed')).toBeVisible();
  await expect(inherited.getByRole('heading')).toHaveText([
    'Rules 3',
    'Skills 1',
    'Agent profiles 1',
  ]);
  await expectAccessible(page);

  // Reading one first shows what would be copied.
  await inherited.getByRole('link', { name: 'code-style' }).click();
  const dialog = page.getByRole('dialog', { name: 'code-style' });
  await expect(dialog).toContainText('Write short functions.');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Change for this project' }).click();
  const editor = page.getByRole('textbox', { name: 'code-style.md' });
  await expect(editor).toHaveValue('Write short functions.\n');
  await editor.fill('Long functions are fine here.');
  await page.getByRole('button', { name: 'Save file' }).click();
  await expect(page.getByText('Saved just now')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Back to the project' }).click();
  await expect(row(page, 'code-style')).toContainText("Instead of the workspace's");

  await page.getByRole('switch', { name: 'Use release' }).click();
  await expect(changed.getByText('Switched off')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Use release' })).not.toBeChecked();

  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Name').fill('checkout');
  await page.getByLabel('The rule').fill('Never log a card number.');
  await page.getByRole('button', { name: 'Create and edit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'checkout' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete rule' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the project' }).click();
  await expect(row(page, 'checkout')).toContainText('Only here');
  await expectAccessible(page);

  // The workspace has its own text still, and the project takes it again in one action.
  await page.getByRole('button', { name: "Go back to the workspace's code-style" }).click();
  await expectAccessible(page);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: "Use the workspace's", exact: true })
    .click();
  await expect(inherited.getByRole('link', { name: 'code-style' })).toBeVisible();
  await page.getByRole('switch', { name: 'Use release' }).click();
  await expect(inherited.getByRole('switch', { name: 'Use release' })).toBeChecked();
  await expect(changed.getByRole('listitem').getByRole('link')).toHaveText(['checkout']);

  await openSection(page, 'Audit log');
  await expect(page.getByText(`release in ${repository}`)).toHaveCount(2);
});

test('what the workspace deletes stays with the project that changed it, and says so', async ({
  app: { page },
  call,
  github,
  connected,
}) => {
  const { projectId, inside } = await addLibrary(call, github, connected);
  const place = `${inside}/projects/${projectId}`;
  const style = { kind: 'rule', name: 'code-style' };
  await call('POST', `${place}/replaced-items`, style);
  await call('PUT', `${place}/switched-items`, { kind: 'skill', name: 'release', on: false });
  await openSection(page, 'Rules and skills');
  for (const [name, kind] of [
    ['code-style', 'rule'],
    ['release', 'skill'],
  ] as const) {
    await page.getByRole('link', { name, exact: true }).click();
    await page.getByRole('button', { name: `Delete ${kind}` }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: `Delete ${kind}` })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Rules and skills' })).toBeVisible();
  }
  await page.getByRole('tab', { name: 'Projects' }).click();
  await expectAccessible(page);
  await page.getByRole('link', { name: repository }).click();
  await expect(row(page, 'code-style')).toContainText('The workspace no longer has it');
  await expect(page.getByText('The workspace no longer has it')).toHaveCount(2);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Forget release' }).click();
  await expect(page.getByText('Switched off')).toBeHidden();
  await page.getByRole('link', { name: 'code-style' }).click();
  await page.getByRole('button', { name: 'Delete rule' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete rule' }).click();
  await expect(page.getByText('Nothing is changed')).toBeVisible();
});

test('a default rule is changed for one project only, and goes when the project is removed', async ({
  app: { page },
  call,
  github,
  connected,
}) => {
  await addLibrary(call, github, connected);
  await openSection(page, 'Projects');
  await page.getByRole('link', { name: repository }).click();
  await page.getByRole('link', { name: 'Default review rules' }).click();
  await page.getByRole('button', { name: 'Change for this project' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'review' })).toBeVisible();
  await page.getByRole('button', { name: 'Go back to the default' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Use the default' }).click();
  await expect(page.getByRole('link', { name: 'Default review rules' })).toBeVisible();
  await expect(page.getByText('Nothing is changed')).toBeVisible();

  await page.getByRole('switch', { name: 'Use release' }).click();
  await expect(page.getByText('Switched off')).toBeVisible();
  await page.getByRole('link', { name: 'Back to projects' }).click();
  await page.getByRole('button', { name: `Remove ${repository}` }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('that only this project has are deleted for good');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Remove project' }).click();
  await expect(page.getByText('No projects yet')).toBeVisible();
});
