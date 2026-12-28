import { expect, test } from 'bun:test';
import * as contracts from './index';

const routes = Object.entries(contracts).flatMap(([name, value]) =>
  name.endsWith('Route') ? [value as contracts.RouteContract] : [],
);

test('every endpoint is declared once', () => {
  const addresses = routes.map(({ method, path }) => `${method} ${path}`);
  expect(addresses.length).toBeGreaterThan(15);
  expect(addresses).toEqual([...new Set(addresses)]);
});

test('a password needs length and variety', () => {
  const accepts = (password: string) => contracts.newPasswordSchema.safeParse(password).success;
  expect(accepts('correct horse battery')).toBe(true);
  expect(accepts('Sh0rt!')).toBe(false);
  expect(accepts('aaaaaaaaaaaaaaaaaaaa')).toBe(false);
  expect(accepts('correct horse '.repeat(20))).toBe(false);
});
