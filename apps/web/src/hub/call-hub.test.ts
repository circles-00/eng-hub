import { afterEach, beforeEach, expect, type Mock, spyOn, test } from 'bun:test';
import { healthRoute, listAuditRoute, replaceTokenRoute } from '@eng/contracts';
import { callHub, HubError } from './call-hub';

let fetchSpy: Mock<typeof fetch>;

beforeEach(() => {
  fetchSpy = spyOn(globalThis, 'fetch');
});

// Every test file shares one global scope, so a spy left behind breaks the others.
afterEach(() => {
  fetchSpy.mockRestore();
});

const callHealth = () => callHub(healthRoute, {});

async function failureOf(call: Promise<unknown>): Promise<HubError> {
  try {
    await call;
  } catch (error) {
    if (error instanceof HubError) return error;
    throw error;
  }
  throw new Error('expected the call to fail');
}

test('returns the checked body', async () => {
  fetchSpy.mockResolvedValue(Response.json({ status: 'ok' }));
  expect(await callHealth()).toEqual({ status: 'ok' });
  expect(fetchSpy.mock.calls[0]?.[0]).toBe('/api/health');
});

test('puts parameters, query and body where they belong', async () => {
  const emptyPage = () => Response.json({ entries: [], older: null });
  fetchSpy.mockResolvedValueOnce(emptyPage()).mockResolvedValueOnce(emptyPage());
  const params = { workspaceId: 'a/b' };
  await callHub(listAuditRoute, { params, query: { before: '42' } });
  expect(fetchSpy.mock.calls[0]?.[0]).toBe('/api/w/a%2Fb/audit?before=42');
  await callHub(listAuditRoute, { params, query: {} });
  expect(fetchSpy.mock.calls[1]?.[0]).toBe('/api/w/a%2Fb/audit');

  const connection = {
    id: 'c',
    service: 'github',
    label: 'Work',
    address: null,
    email: null,
    lastCheck: null,
    status: 'not_checked',
  };
  fetchSpy.mockResolvedValue(Response.json(connection));
  await callHub(replaceTokenRoute, {
    params: { workspaceId: 'w', connectionId: 'c' },
    body: { token: 'secret' },
  });
  expect(fetchSpy.mock.calls[2]?.[0]).toBe('/api/w/w/connections/c/token');
  expect(fetchSpy.mock.calls[2]?.[1]).toMatchObject({ method: 'PUT', body: '{"token":"secret"}' });
});

test('a failed connection means the hub is unreachable', async () => {
  fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'));
  expect((await failureOf(callHealth())).reason).toBe('unreachable');
});

test('an error page from a proxy means the hub is unreachable', async () => {
  fetchSpy.mockResolvedValue(new Response('Bad gateway', { status: 502 }));
  expect((await failureOf(callHealth())).reason).toBe('unreachable');
});

test('a refusal carries what the hub said', async () => {
  const error = { code: 'not_found', message: 'No such API route.' };
  fetchSpy.mockResolvedValue(Response.json({ error }, { status: 404 }));
  expect(await failureOf(callHealth())).toMatchObject({ reason: 'refused', ...error });
});

test.each([
  ['another shape', Response.json({ status: 'fine' })],
  ['a page', new Response('<!doctype html>')],
])('a success holding %s is unexpected', async (_label, response) => {
  fetchSpy.mockResolvedValue(response);
  expect((await failureOf(callHealth())).reason).toBe('unexpected');
});
