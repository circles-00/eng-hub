import { afterEach, beforeEach, expect, test } from 'bun:test';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  changeWorkspaceRoute,
  createWorkspaceRoute,
  listAuditRoute,
  listConnectionsRoute,
  listWorkspacesRoute,
  type Workspace,
} from '@eng/contracts';
import { createTestHub, readAs, type TestHub } from '../test-hub';

let hub: TestHub;
let session: string;

beforeEach(async () => {
  hub = await createTestHub();
  session = await hub.setUp();
});

afterEach(() => hub.close());

const send = (method: string, path: string, body?: unknown) =>
  hub.request(method, path, { session, body });

async function createWorkspace(name = 'Acme'): Promise<Workspace> {
  const response = await send('POST', '/api/workspaces', { name, colour: 'teal' });
  return readAs(createWorkspaceRoute, response);
}

test('a workspace is created, changed, archived and restored', async () => {
  const { id } = await createWorkspace('  Acme  ');
  await createWorkspace('Side project');
  const path = `/api/workspaces/${id}`;
  await send('PATCH', path, { name: 'Acme Corp', colour: 'indigo' });
  await send('PATCH', path, { archived: true });

  const { workspaces } = await readAs(listWorkspacesRoute, await send('GET', '/api/workspaces'));
  expect(workspaces).toEqual([
    { id, name: 'Acme Corp', colour: 'indigo', archived: true },
    { id: expect.any(String), name: 'Side project', colour: 'teal', archived: false },
  ]);
  const restored = await send('PATCH', path, { archived: false });
  expect((await readAs(changeWorkspaceRoute, restored)).archived).toBe(false);
  expect(await readdir(join(hub.folder, 'data/workspaces'))).toHaveLength(2);
});

test.each([
  ['no name', { name: '   ', colour: 'teal' }],
  ['a name that is too long', { name: 'x'.repeat(61), colour: 'teal' }],
  ['an unknown colour', { name: 'Acme', colour: 'rainbow' }],
  ['nothing', undefined],
])('a workspace with %s is refused', async (_label, body) => {
  expect((await send('POST', '/api/workspaces', body)).status).toBe(400);
  expect(hub.storage.workspaces.list()).toEqual([]);
});

test('a token is never in an answer, the audit log or the hub log', async () => {
  const { id } = await createWorkspace();
  const connections = `/api/w/${id}/connections`;
  const body = { service: 'gitlab', label: 'Work account', token: 'glpat-first' };
  const saved = await send('POST', connections, body);
  const listed = await send('GET', connections);
  const [connection] = (await readAs(listConnectionsRoute, listed)).connections;
  expect(connection).toEqual({
    id: expect.any(String),
    service: 'gitlab',
    label: 'Work account',
    address: null,
    status: 'not_checked',
  });

  const path = `${connections}/${connection?.id}`;
  const responses = [
    saved,
    await send('PUT', `${path}/token`, { token: 'glpat-second' }),
    await send('GET', connections),
    await send('PUT', `${path}/token`, { token: 'glpat- with space' }),
    await send('DELETE', path),
    await send('GET', `/api/w/${id}/audit`),
  ];
  expect(responses.map(({ status }) => status)).toEqual([200, 200, 200, 400, 200, 200]);
  const texts = await Promise.all(responses.map((response) => response.text()));
  expect([...texts, ...hub.logLines].join('\n')).not.toContain('glpat-');
  expect(JSON.parse(texts.at(-1) ?? '').entries).toHaveLength(4);
});

test('the audit log comes in pages', async () => {
  const { id } = await createWorkspace();
  const { audit } = hub.storage.contexts.open(id);
  for (let index = 1; index < 60; index += 1) audit.record('connection_saved', `Label ${index}`);

  const first = await readAs(listAuditRoute, await send('GET', `/api/w/${id}/audit`));
  expect(first.entries).toHaveLength(50);
  const second = await readAs(
    listAuditRoute,
    await send('GET', `/api/w/${id}/audit?before=${first.older}`),
  );
  expect(second.entries).toHaveLength(10);
  expect(second.older).toBeNull();
  expect((await send('GET', `/api/w/${id}/audit?before=x`)).status).toBe(400);
});
