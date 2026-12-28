import { afterEach, beforeEach, expect, type Mock, spyOn, test } from 'bun:test';
import { healthRoute } from '@eng/contracts';
import { callHub } from './call-hub';

let fetchSpy: Mock<typeof fetch>;

beforeEach(() => {
  fetchSpy = spyOn(globalThis, 'fetch');
});

// Every test file shares one global scope, so a spy left behind breaks the others.
afterEach(() => {
  fetchSpy.mockRestore();
});

function callHealth() {
  return callHub(healthRoute, new AbortController().signal);
}

test('returns the checked body', async () => {
  fetchSpy.mockResolvedValue(Response.json({ status: 'ok' }));
  expect(await callHealth()).toEqual({ ok: true, value: { status: 'ok' } });
  expect(fetchSpy.mock.calls[0]?.[0]).toBe('/api/health');
});

test('a failed connection means the hub is unreachable', async () => {
  fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'));
  expect(await callHealth()).toEqual({ ok: false, reason: 'unreachable' });
});

test('an error page from a proxy means the hub is unreachable', async () => {
  fetchSpy.mockResolvedValue(new Response('Bad gateway', { status: 502 }));
  expect(await callHealth()).toEqual({ ok: false, reason: 'unreachable' });
});

test('a refusal carries what the hub said', async () => {
  const error = { code: 'not_found', message: 'No such API route.' } as const;
  fetchSpy.mockResolvedValue(Response.json({ error }, { status: 404 }));
  expect(await callHealth()).toEqual({ ok: false, reason: 'refused', error });
});

test.each([
  ['another shape', Response.json({ status: 'fine' })],
  ['a page', new Response('<!doctype html>')],
])('a success holding %s is unexpected', async (_label, response) => {
  fetchSpy.mockResolvedValue(response);
  expect(await callHealth()).toEqual({ ok: false, reason: 'unexpected' });
});
