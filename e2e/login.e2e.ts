import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, type Page } from '@playwright/test';
import { expectAccessible, openSection, password, test } from './app';

const resetScript = fileURLToPath(new URL('../apps/hub/src/reset-password.ts', import.meta.url));

async function signIn(page: Page, chosen = password) {
  await page.getByLabel('Password').fill(chosen);
  await page.getByRole('button', { name: 'Sign in with password' }).click();
}

const loginTitle = { name: 'Sign in to eng-system' };

test('set up explains mistakes and keeps what was typed', async ({ page, hub }) => {
  await page.goto('/w/anything/connections');
  await expect(page).toHaveURL(/\/setup$/);
  await expectAccessible(page);
  const save = page.getByRole('button', { name: 'Save password and sign in' });
  await save.click();
  await expect(page.getByText('Enter the setup code.')).toBeVisible();
  await expect(page.getByLabel('Setup code')).toBeFocused();

  await page.getByLabel('Setup code').fill('a-guess');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Repeat the password').fill('something else');
  await save.click();
  await expect(page.getByText('This is not the same password.')).toBeVisible();
  await page.getByLabel('Repeat the password').fill(password);
  await save.click();
  await expect(page.getByRole('alert')).toContainText('not the setup code');

  await page.getByLabel('Setup code').fill((await hub.setupCode()).toUpperCase());
  await save.click();
  await expect(page.getByRole('heading', { name: 'Create a workspace' })).toBeVisible();
});

test('signing out and in returns to the page a link was for', async ({ app: { page } }) => {
  await openSection(page, 'Sign-in');
  const address = page.url();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', loginTitle)).toBeVisible();

  await page.goto(address.replace('sign-in', 'audit'));
  await expect(page.getByRole('heading', loginTitle)).toBeVisible();
  await expectAccessible(page);
  await signIn(page, 'wrong password');
  await expect(page.getByRole('alert')).toContainText('Wrong password.');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
});

test('a link to sign in cannot lead to another site', async ({ app: { page } }) => {
  await page.goto('/login?back=https://example.com/w/');
  await expect(page.getByRole('heading', { name: 'Connections' })).toBeVisible();
});

test('a passkey is added, signs in, and is removed after asking', async ({ app: { page } }) => {
  const devTools = await page.context().newCDPSession(page);
  await devTools.send('WebAuthn.enable');
  await devTools.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await openSection(page, 'Sign-in');
  await page.getByRole('button', { name: 'Add passkey' }).click();
  const passkeys = page.getByRole('list', { name: 'Passkeys' });
  await expect(passkeys).toContainText('For localhost');
  await page.getByRole('button', { name: 'Add passkey' }).click();
  await expect(page.getByRole('alert')).toContainText('already has a passkey');

  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(passkeys).toContainText('Used just now');

  await passkeys.getByRole('button', { name: /^Remove passkey/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove this passkey?' });
  await dialog.getByRole('button', { name: 'Remove passkey' }).click();
  await expect(page.getByText('No passkeys yet')).toBeVisible();
});

test('another device is signed out after asking', async ({ app: { page }, browser, baseURL }) => {
  const context = await browser.newContext({ ...(baseURL && { baseURL }) });
  const other = await context.newPage();
  await other.goto('/');
  await signIn(other);
  await expect(other.getByRole('heading', { name: 'Connections' })).toBeVisible();

  await openSection(page, 'Sign-in');
  const devices = page.getByRole('list', { name: 'Signed-in devices' });
  await expect(devices.getByRole('listitem')).toHaveCount(2);
  await devices.getByRole('button', { name: /^Sign out/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign this device out?' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Sign device out' }).click();
  await expect(devices.getByRole('listitem')).toHaveCount(1);

  await other.reload();
  await expect(other.getByRole('heading', loginTitle)).toBeVisible();
  await context.close();
});

test('the password is changed, and a lost one reset on the machine', async ({
  app: { page },
  hub,
}) => {
  await openSection(page, 'Sign-in');
  await page.getByLabel('Current password').fill(password);
  await page.getByLabel('New password', { exact: true }).fill('a new long password');
  await page.getByLabel('Repeat the new password').fill('a new long password');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('Password changed.')).toBeVisible();
  await expect(page.getByLabel('Current password')).toHaveValue('');

  const { stdout } = await promisify(execFile)('bun', [resetScript], {
    env: { ...process.env, ...hub.environment },
  });
  const reset = /New password: (\S+)/.exec(stdout)?.[1] ?? '';
  await page.reload();
  await expect(page.getByRole('heading', loginTitle)).toBeVisible();
  await signIn(page, reset);
  await expect(page.getByRole('heading', { name: 'Sign-in' })).toBeVisible();
});
