import { expect, test } from 'bun:test';
import { createFakeClock, createFakeLoginStore, fakePasswordHasher } from '@eng/testing';
import { createPasswordLogin } from './password-login';

const password = 'correct horse battery';
const device = 'Chrome on Android';

function createLogin() {
  const clock = createFakeClock();
  const store = createFakeLoginStore();
  const login = createPasswordLogin({
    store,
    hasher: fakePasswordHasher,
    clock,
    setupCode: 'the-code',
  });
  return { login, clock, store };
}

async function createReadyLogin() {
  const { login, ...rest } = createLogin();
  expect((await login.setUp('the-code', password, device)).ok).toBe(true);
  return { login, ...rest };
}

function problemOf(
  result: Awaited<ReturnType<ReturnType<typeof createPasswordLogin>['logIn' | 'change']>>,
) {
  return result.ok ? undefined : result.problem;
}

test('set up needs the code and works once', async () => {
  const { login } = createLogin();
  expect(login.isSetUp()).toBe(false);
  expect(problemOf(await login.setUp('a-guess', password, device))?.code).toBe('forbidden');
  expect(login.isSetUp()).toBe(false);

  expect((await login.setUp('the-code', password, device)).ok).toBe(true);
  expect(login.isSetUp()).toBe(true);
  expect(problemOf(await login.setUp('the-code', 'another password', device))?.code).toBe(
    'conflict',
  );
  expect((await login.logIn(password, device)).ok).toBe(true);
});

test('two set ups at once leave one password', async () => {
  const { login } = createLogin();
  const results = await Promise.all([
    login.setUp('the-code', password, device),
    login.setUp('the-code', 'another password', device),
  ]);
  expect(results.filter(({ ok }) => ok)).toHaveLength(1);
  expect((await login.logIn(password, device)).ok).toBe(true);
});

test('nobody signs in before set up', async () => {
  expect(problemOf(await createLogin().login.logIn('', device))?.code).toBe('conflict');
});

test('five wrong passwords block even the right one, for longer each time', async () => {
  const { login, clock } = await createReadyLogin();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    expect(problemOf(await login.logIn('wrong', device))?.message).toBe('Wrong password.');
  }
  expect(problemOf(await login.logIn(password, device))).toEqual({
    code: 'too_many_attempts',
    message: 'Too many attempts. Try again in 30 seconds.',
  });

  clock.advance(30_000);
  expect(problemOf(await login.logIn('wrong', device))?.code).toBe('forbidden');
  expect(problemOf(await login.logIn('wrong', device))?.message).toContain('60 seconds');

  clock.advance(60_000);
  expect((await login.logIn(password, device)).ok).toBe(true);
  expect(problemOf(await login.logIn('wrong', device))?.code).toBe('forbidden');
  expect((await login.logIn(password, device)).ok).toBe(true);
});

test('the wait never passes 15 minutes', async () => {
  const { login, clock } = await createReadyLogin();
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await login.logIn('wrong', device);
    clock.advance(15 * 60_000);
  }
  expect((await login.logIn(password, device)).ok).toBe(true);
});

test('guesses sent all at once are limited too', async () => {
  const { login } = await createReadyLogin();
  const results = await Promise.all(Array.from({ length: 50 }, () => login.logIn('wrong', device)));
  const checked = results.filter((result) => problemOf(result)?.code === 'forbidden');
  expect(checked).toHaveLength(5);
});

test('changing the password needs the current one', async () => {
  const { login } = await createReadyLogin();
  expect(problemOf(await login.change('wrong', 'a new long password', ''))?.code).toBe('forbidden');
  expect((await login.logIn(password, device)).ok).toBe(true);

  expect((await login.change(password, 'a new long password', '')).ok).toBe(true);
  expect((await login.logIn(password, device)).ok).toBe(false);
  expect((await login.logIn('a new long password', device)).ok).toBe(true);
});

test('guessing the current password is limited too', async () => {
  const { login } = await createReadyLogin();
  for (let attempt = 0; attempt < 5; attempt += 1) await login.change('wrong', password, '');
  expect(problemOf(await login.change(password, password, ''))?.code).toBe('too_many_attempts');
});

test('a password reset from outside works at once, even after too many attempts', async () => {
  const { login, store } = await createReadyLogin();
  for (let attempt = 0; attempt < 5; attempt += 1) await login.logIn('wrong', device);
  store.passwords.replace(await fakePasswordHasher.hash('reset password'));
  expect((await login.logIn('reset password', device)).ok).toBe(true);
});

test('guesses of the setup code are limited', async () => {
  const { login } = createLogin();
  for (let attempt = 0; attempt < 5; attempt += 1) await login.setUp('a-guess', password, device);
  expect(problemOf(await login.setUp('the-code', password, device))?.code).toBe(
    'too_many_attempts',
  );
});
