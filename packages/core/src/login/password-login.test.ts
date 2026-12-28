import { expect, test } from 'bun:test';
import { createFakeClock, createFakePasswords, fakePasswordHasher } from '@eng/testing';
import { createPasswordLogin } from './password-login';

const password = 'correct horse battery';

function createLogin() {
  const clock = createFakeClock();
  const login = createPasswordLogin({
    passwords: createFakePasswords(),
    hasher: fakePasswordHasher,
    clock,
    setupCode: 'the-code',
  });
  return { login, clock };
}

async function createReadyLogin() {
  const { login, clock } = createLogin();
  expect((await login.setUp('the-code', password)).ok).toBe(true);
  return { login, clock };
}

function problemOf(result: Awaited<ReturnType<ReturnType<typeof createPasswordLogin>['logIn']>>) {
  return result.ok ? undefined : result.problem;
}

test('set up needs the code and works once', async () => {
  const { login } = createLogin();
  expect(login.isSetUp()).toBe(false);
  expect(problemOf(await login.setUp('a-guess', password))?.code).toBe('forbidden');
  expect(login.isSetUp()).toBe(false);

  expect((await login.setUp('the-code', password)).ok).toBe(true);
  expect(login.isSetUp()).toBe(true);
  expect(problemOf(await login.setUp('the-code', 'another password'))?.code).toBe('conflict');
  expect((await login.logIn(password)).ok).toBe(true);
});

test('two set ups at once leave one password', async () => {
  const { login } = createLogin();
  const results = await Promise.all([
    login.setUp('the-code', password),
    login.setUp('the-code', 'another password'),
  ]);
  expect(results.filter(({ ok }) => ok)).toHaveLength(1);
  expect((await login.logIn(password)).ok).toBe(true);
});

test('nobody signs in before set up', async () => {
  expect(problemOf(await createLogin().login.logIn(''))?.code).toBe('conflict');
});

test('five wrong passwords block even the right one, for longer each time', async () => {
  const { login, clock } = await createReadyLogin();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    expect(problemOf(await login.logIn('wrong'))?.message).toBe('Wrong password.');
  }
  expect(problemOf(await login.logIn(password))).toEqual({
    code: 'too_many_attempts',
    message: 'Too many attempts. Try again in 30 seconds.',
  });

  clock.advance(30_000);
  expect(problemOf(await login.logIn('wrong'))?.code).toBe('forbidden');
  expect(problemOf(await login.logIn('wrong'))?.message).toContain('60 seconds');

  clock.advance(60_000);
  expect((await login.logIn(password)).ok).toBe(true);
  expect(problemOf(await login.logIn('wrong'))?.code).toBe('forbidden');
  expect((await login.logIn(password)).ok).toBe(true);
});

test('the wait never passes 15 minutes', async () => {
  const { login, clock } = await createReadyLogin();
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await login.logIn('wrong');
    clock.advance(15 * 60_000);
  }
  expect((await login.logIn(password)).ok).toBe(true);
});

test('guesses sent all at once are limited too', async () => {
  const { login } = await createReadyLogin();
  const results = await Promise.all(Array.from({ length: 50 }, () => login.logIn('wrong')));
  const checked = results.filter((result) => problemOf(result)?.code === 'forbidden');
  expect(checked).toHaveLength(5);
});

test('guesses of the setup code are limited', async () => {
  const { login } = createLogin();
  for (let attempt = 0; attempt < 5; attempt += 1) await login.setUp('a-guess', password);
  expect(problemOf(await login.setUp('the-code', password))?.code).toBe('too_many_attempts');
});
