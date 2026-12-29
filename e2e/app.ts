import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test as hubTest } from './hub';

export const password = 'correct horse battery';

/** Fails if the browser reported an error in the code or something its content policy refused. */
export const test = hubTest.extend<{ app: { page: Page } }>({
  // Passkeys need a host name, and the hub logs the address with an IP.
  baseURL: async ({ hub }, use) => use(hub.url.replace('127.0.0.1', 'localhost')),
  /** The page, with the hub set up and a workspace called Acme open. */
  app: async ({ page, hub }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => {
      if (message.text().includes('Content Security Policy')) problems.push(message.text());
    });
    await setUp(page, await hub.setupCode());
    await createWorkspace(page, 'Acme');
    await use({ page });
    expect(problems).toEqual([]);
  },
});

export async function setUp(page: Page, code: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Setup code').fill(code);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Repeat the password').fill(password);
  await page.getByRole('button', { name: 'Save password and sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Create a workspace' })).toBeVisible();
}

export async function createWorkspace(page: Page, name: string): Promise<void> {
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
}

/** Opens a section from the sidebar, or on phones from the tabs or More. */
export async function openSection(page: Page, name: string): Promise<void> {
  if (name === 'Workspaces' || name === 'Sign-in') {
    const account = page.getByRole('button', { name: 'My account' });
    const more = page.getByRole('button', { name: 'More' });
    await expect(account.or(more).first()).toBeVisible();
    if (await account.isVisible()) {
      await account.click();
    } else {
      await more.click();
    }
    await page.getByRole('menuitem', { name, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    return;
  }
  // It can have a count behind it.
  const link = page.getByRole('link', { name: new RegExp(`^${name}( \\d+ need you)?$`) });
  const more = page.getByRole('button', { name: 'More' });
  // After a reload neither is there yet, and only a phone has More.
  await expect(link.or(more).first()).toBeVisible();
  if (await link.isVisible()) {
    if ((await link.getAttribute('aria-expanded')) === 'true') {
      await page
        .getByRole('group', { name: `${name} pages` })
        .getByRole('link')
        .first()
        .click();
    } else {
      await link.click();
    }
  } else {
    await more.click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  }
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** Its pages are in the sidebar, or where there is none in a strip over the page. */
export async function openSettingsPage(page: Page, name: string, title = name): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .or(page.getByRole('group', { name: 'Settings pages' }))
    .getByRole('link', { name, exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

export async function expectAccessible(page: Page): Promise<void> {
  // Halfway through fading in, text has less contrast than it ends up with. Spinners never end.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        ({ effect, playState }) =>
          playState !== 'running' || effect?.getComputedTiming().endTime === Infinity,
      ),
  );
  const { violations } = await new AxeBuilder({ page })
    // The page behind an open dialog is dimmed on purpose, and nobody can use it then.
    .exclude('[data-aria-hidden="true"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.flatMap(({ id, nodes }) => nodes.map((node) => `${id}: ${node.html}`))).toEqual(
    [],
  );
  const tooWide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(tooWide).toBe(false);
}
