import { expect, type Page } from '@playwright/test';
import { expectAccessible } from './app';
import { galleryTest as test } from './hub';

const addresses = [
  '/northwind/today',
  '/northwind/reviews',
  '/northwind/reviews/1284',
  '/northwind/agents',
  '/side/tickets',
  '/northwind/tickets/SHOP-412',
  '/northwind/components/buttons',
  '/northwind/components/fields',
  '/northwind/components/overlays',
  '/northwind/components/lists',
  '/northwind/components/messages',
  '/northwind/components/colours',
];

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every page is accessible and fits in ${colorScheme}`, async ({ gallery, hasTouch }) => {
    test.setTimeout(90_000);
    // Animations would be measured half way.
    await gallery.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    for (const address of addresses) {
      await gallery.goto(address);
      await expect(gallery.getByRole('heading', { level: 1 })).toBeVisible();
      await expectAccessible(gallery);
      expect(await measure(gallery), address).toEqual({
        tooWide: false,
        small: hasTouch ? [] : expect.anything(),
      });
    }
  });

  test(`menus and dialogs are accessible in ${colorScheme}`, async ({ gallery }) => {
    await gallery.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await gallery.goto('/northwind/components/overlays');
    await gallery.getByRole('button', { name: 'Agent actions' }).click();
    await expect(gallery.getByRole('menu')).toBeVisible();
    await expectAccessible(gallery);
    await gallery.keyboard.press('Escape');
    for (const name of ['Remove worktree', 'One that is out of date', 'One that failed']) {
      await gallery.getByRole('button', { name }).click();
      await expect(gallery.getByRole('dialog')).toBeVisible();
      await expectAccessible(gallery);
      await gallery.keyboard.press('Escape');
    }
  });
}

test('a destructive confirmation starts on Cancel, keeps the focus and gives it back', async ({
  gallery,
  viewport,
}) => {
  await gallery.goto('/northwind/components/overlays');
  const opener = gallery.getByRole('button', { name: 'Remove worktree' });
  await opener.focus();
  await gallery.keyboard.press('Enter');
  const dialog = gallery.getByRole('dialog', { name: 'Remove this worktree?' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  for (const name of ['Remove worktree', 'Close', 'Cancel']) {
    await gallery.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name })).toBeFocused();
  }
  if (viewport && viewport.width < 640) {
    await expect
      .poll(async () => {
        const box = await dialog.boundingBox();
        return box && [box.x, box.width, Math.round(box.y + box.height)];
      })
      .toEqual([0, viewport.width, viewport.height]);
  }
  await gallery.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('the page behind a dialog does not scroll or shift', async ({ gallery, isMobile }) => {
  await gallery.setViewportSize({ width: 1100, height: 400 });
  await gallery.goto('/northwind/agents');
  const title = gallery.getByRole('heading', { level: 1, includeHidden: true });
  await gallery.getByRole('button', { name: 'Start agent' }).click();
  await expect(gallery.getByRole('dialog')).toBeVisible();
  const before = await title.boundingBox();
  // Mobile emulation has no wheel.
  if (isMobile) await expect(gallery.locator('html')).toHaveCSS('overflow', 'hidden');
  else await gallery.mouse.wheel(0, 200);
  await gallery.waitForTimeout(200);
  expect(await title.boundingBox()).toEqual(before);
});

test('a menu works with the arrow keys and gives the focus back', async ({ gallery }) => {
  await gallery.goto('/northwind/components/overlays');
  const opener = gallery.getByRole('button', { name: 'Agent actions' });
  await opener.focus();
  await gallery.keyboard.press('Enter');
  await expect(gallery.getByRole('menuitem', { name: 'View changes' })).toBeFocused();
  // Restart can't be chosen, so it is passed over.
  await gallery.keyboard.press('ArrowDown');
  await expect(gallery.getByRole('menuitem', { name: 'Stop agent' })).toBeFocused();
  await gallery.keyboard.press('Enter');
  await expect(gallery.getByText('Chosen: Stop agent')).toBeVisible();
  await expect(opener).toBeFocused();
});

test('a tap outside a menu only closes the menu', async ({ gallery, hasTouch }) => {
  await gallery.goto('/northwind/components/overlays');
  await gallery.getByRole('button', { name: 'Agent actions' }).click();
  const menu = gallery.getByRole('menu');
  await expect(menu).toBeVisible();
  const underneath = await gallery.getByRole('button', { name: 'One that failed' }).boundingBox();
  if (!underneath) throw new Error('The button under the menu is not on the page');
  const x = underneath.x + underneath.width - 4;
  const y = underneath.y + underneath.height - 4;
  await (hasTouch ? gallery.touchscreen.tap(x, y) : gallery.mouse.click(x, y));
  await expect(menu).toBeHidden();
  await expect(gallery.getByRole('dialog')).toBeHidden();
});

test('a select inside a dialog works by keyboard', async ({ gallery, hasTouch }) => {
  await gallery.goto('/northwind/agents');
  await gallery.getByRole('button', { name: 'Start agent' }).click();
  const dialog = gallery.getByRole('dialog');
  const machine = dialog.getByLabel('Machine');
  await machine.focus();
  await gallery.keyboard.press('Space');
  await gallery.keyboard.press('ArrowDown');
  await gallery.keyboard.press('Enter');
  await expect(machine).toHaveValue('work-laptop');
  // On touch the list belongs to the device, and so does closing it.
  if (hasTouch) return;

  await gallery.keyboard.press('Space');
  await expect(gallery.locator('select:open')).toBeVisible();
  await gallery.keyboard.press('Escape');
  await expect(gallery.locator('select:open')).toHaveCount(0);
  await expect(dialog).toBeVisible();
});

test('a text area grows with its text', async ({ gallery }) => {
  await gallery.goto('/northwind/components/fields');
  const prompt = gallery.getByLabel('Prompt');
  const before = await prompt.boundingBox();
  await prompt.fill('one line\n'.repeat(8));
  const after = await prompt.boundingBox();
  expect(after?.height).toBeGreaterThan(before?.height ?? Number.POSITIVE_INFINITY);
});

test('a finding can be accepted, undone and posted', async ({ gallery }) => {
  await gallery.goto('/northwind/reviews/1284');
  await gallery.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(gallery.getByText('1 accepted, 0 dismissed, 3 undecided')).toBeVisible();
  const next = gallery.getByRole('button', { name: /^A refund the bank rejects/ });
  await expect(next).toHaveAttribute('aria-expanded', 'true');

  await gallery.getByRole('button', { name: 'Previous finding' }).click();
  await gallery.getByRole('button', { name: 'Undo accept' }).click();
  await expect(gallery.getByText('0 accepted, 0 dismissed, 4 undecided')).toBeVisible();

  await gallery.getByRole('button', { name: 'Accept', exact: true }).click();
  await gallery.getByRole('link', { name: 'Review and submit' }).click();
  await gallery.getByRole('button', { name: 'Post 1 comment' }).click();
  await expect(gallery.getByText('Posted 1 comment to storefront #1284 on GitHub')).toBeVisible();
});

test('stopping an agent asks first, and names what stops', async ({ gallery }) => {
  await gallery.goto('/northwind/agents');
  await gallery.getByRole('button', { name: 'Stop', exact: true }).click();
  const dialog = gallery.getByRole('dialog', { name: 'Stop this agent?' });
  await expect(dialog).toContainText('Make refunds idempotent');
  // On phones the tabs must not cover this button.
  await dialog.getByRole('button', { name: 'Stop agent' }).click({ timeout: 3_000 });
  await expect(gallery.getByText('Stopped')).toBeVisible();
});

test('the workspace and the theme colour the whole page', async ({ gallery, viewport }) => {
  await gallery.emulateMedia({ colorScheme: 'light' });
  await gallery.goto('/northwind/today');
  await gallery.getByRole('button', { name: 'Workspace: Northwind' }).click();
  await gallery.getByRole('menuitemradio', { name: 'Side projects' }).click();
  await expect(gallery).toHaveURL(/\/side\/today$/);
  await expect(gallery.locator('html')).toHaveAttribute('data-workspace-colour', 'teal');

  if (viewport && viewport.width < 1024) {
    await gallery.getByRole('button', { name: 'More' }).click();
    await gallery.getByRole('menuitem', { name: 'Dark theme' }).click();
  } else {
    await gallery.getByRole('button', { name: 'Dark theme' }).click();
  }
  await expect(gallery.locator('body')).toHaveCSS('background-color', 'rgb(19, 20, 19)');
});

test('copies a command at an address without https', async ({ gallery, galleryUrl }) => {
  // Browsers trust 127.0.0.1, so the page is given a name that they do not trust.
  await gallery.route('http://hub.test/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const response = await route.fetch({ url: `${galleryUrl}${pathname}` });
    const headers = response.headers();
    // Chromium warns that it ignores these at such an address.
    delete headers['cross-origin-opener-policy'];
    delete headers['origin-agent-cluster'];
    await route.fulfill({ response, headers });
  });
  await gallery.goto('http://hub.test/northwind/components/messages');
  expect(await gallery.evaluate(() => isSecureContext)).toBe(false);
  await gallery.getByRole('button', { name: 'Copy the sign-in command' }).click();
  await expect(gallery.getByText('Copied', { exact: true })).toBeVisible();

  await gallery.goto('http://hub.test/northwind/components/fields');
  const prompt = gallery.getByRole('textbox', { name: 'Prompt' });
  await prompt.focus();
  await gallery.keyboard.press('ControlOrMeta+V');
  await expect(prompt).toHaveValue('claude auth login');
});

test('main content fills the width beside the sidebar on wide screens', async ({
  gallery,
  viewport,
}) => {
  if (!viewport || viewport.width < 1024) return;
  await gallery.setViewportSize({ width: 1920, height: 900 });
  await gallery.goto('/northwind/agents');
  const sidebar = await gallery.locator('nav[aria-label="Sections"]').first().boundingBox();
  const main = await gallery.locator('main').boundingBox();
  expect(sidebar).not.toBeNull();
  expect(main).not.toBeNull();
  if (!sidebar || !main) return;
  const bodyWidth = await gallery.evaluate(() => document.body.clientWidth);
  expect(Math.round(main.x)).toBe(Math.round(sidebar.width));
  expect(Math.round(main.x + main.width)).toBe(bodyWidth);
  await expect(gallery.locator('main')).toHaveCSS('padding-left', '32px');
  await expect(gallery.locator('main')).toHaveCSS('padding-right', '32px');
});

function measure(page: Page) {
  return page.evaluate(() => {
    const targets = document.querySelectorAll('button, select, textarea, label:has(input), a');
    return {
      tooWide: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      small: [...targets]
        // What opens a row is as large as the row.
        .map((target) => (target.closest('li [class*="title"]') ? target.closest('li') : target))
        .filter((target) => {
          const height = target?.getBoundingClientRect().height ?? 0;
          return height > 0 && height < 44;
        })
        .map((target) => target?.textContent),
    };
  });
}
