import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { galleryTest as test } from './hub';

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no accessibility problems in ${colorScheme}`, async ({ gallery }) => {
    // Animations would be measured half way.
    await gallery.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await expectAccessible();
    await gallery.getByRole('button', { name: 'Start agent' }).click();
    await expect(gallery.getByRole('dialog')).toBeVisible();
    await expectAccessible();
    await gallery.keyboard.press('Escape');
    await gallery.getByRole('button', { name: 'Agent actions' }).click();
    await expect(gallery.getByRole('menu')).toBeVisible();
    await expectAccessible();

    async function expectAccessible() {
      const { violations } = await new AxeBuilder({ page: gallery })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(violations).toEqual([]);
    }
  });
}

test('a chosen theme wins over the device', async ({ gallery }) => {
  await gallery.emulateMedia({ colorScheme: 'light' });
  await gallery.getByLabel('Theme').selectOption('dark');
  await expect(gallery.locator('body')).toHaveCSS('background-color', 'rgb(22, 23, 22)');
});

test('a dialog keeps the focus and gives it back', async ({ gallery, viewport }) => {
  const opener = gallery.getByRole('button', { name: 'Remove worktree' });
  await opener.focus();
  await gallery.keyboard.press('Enter');
  const dialog = gallery.getByRole('dialog', { name: 'Remove this worktree?' });
  await expect(dialog.getByRole('button', { name: 'Keep it' })).toBeFocused();
  for (const name of ['Remove worktree', 'Close', 'Keep it']) {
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

test('a menu works with the arrow keys and gives the focus back', async ({ gallery }) => {
  const opener = gallery.getByRole('button', { name: 'Agent actions' });
  await opener.focus();
  await gallery.keyboard.press('Enter');
  await expect(gallery.getByRole('menuitem', { name: 'View changes' })).toBeFocused();
  await gallery.keyboard.press('ArrowDown');
  // Restart can't be chosen, so it is passed over.
  await gallery.keyboard.press('ArrowDown');
  await expect(gallery.getByRole('menuitem', { name: 'Stop agent' })).toBeFocused();
  await gallery.keyboard.press('Enter');
  await expect(gallery.getByText('Chosen: Stop agent')).toBeVisible();
  await expect(opener).toBeFocused();
});

test('a tap outside a menu only closes the menu', async ({ gallery, hasTouch }) => {
  await gallery.getByRole('button', { name: 'Agent actions' }).click();
  const menu = gallery.getByRole('menu');
  await expect(menu).toBeVisible();
  const underneath = await gallery.getByRole('button', { name: 'Remove worktree' }).boundingBox();
  if (!underneath) throw new Error('The button under the menu is not on the page');
  const x = underneath.x + underneath.width - 4;
  const y = underneath.y + 4;
  await (hasTouch ? gallery.touchscreen.tap(x, y) : gallery.mouse.click(x, y));
  await expect(menu).toBeHidden();
  await expect(gallery.getByRole('dialog')).toBeHidden();
});

test('a select inside a dialog works by keyboard', async ({ gallery, hasTouch }) => {
  await gallery.getByRole('button', { name: 'Start agent' }).click();
  const dialog = gallery.getByRole('dialog');
  const machine = dialog.getByLabel('Machine');
  await machine.focus();
  await gallery.keyboard.press('Space');
  await gallery.keyboard.press('ArrowDown');
  await gallery.keyboard.press('Enter');
  await expect(machine).toHaveValue('work');

  await gallery.keyboard.press('Space');
  if (!hasTouch) await expect(gallery.locator('select:open')).toBeVisible();
  await gallery.keyboard.press('Escape');
  await expect(gallery.locator('select:open')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await gallery.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('a text area grows with its text', async ({ gallery }) => {
  const prompt = gallery.getByLabel('Prompt');
  const before = await prompt.boundingBox();
  await prompt.fill('one line\n'.repeat(8));
  const after = await prompt.boundingBox();
  expect(after?.height).toBeGreaterThan(before?.height ?? Number.POSITIVE_INFINITY);
});

test('everything fits the screen, and touch targets are large enough', async ({
  gallery,
  hasTouch,
}) => {
  const { overflow, small } = await gallery.evaluate(() => {
    const targets = document.querySelectorAll('button, select, textarea, label:has(input), main a');
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: [...targets]
        // What opens a row is as large as the row.
        .map((target) => (target.closest('li [class*="title"]') ? target.closest('li') : target))
        .filter((target) => target && target.getBoundingClientRect().height < 44)
        .map((target) => target?.textContent),
    };
  });
  expect(overflow).toBe(0);
  if (hasTouch) expect(small).toEqual([]);
});
