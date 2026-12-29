import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { readdir, rename, rm, truncate } from 'node:fs/promises';
import { join } from 'node:path';
import {
  changeWorkspaceRoute,
  createWorkspaceRoute,
  exportWorkspaceRoute,
  importWorkspaceRoute,
  listAuditRoute,
  listConnectionsRoute,
  listWorkspacesRoute,
  readReviewSettingsRoute,
  type Workspace,
} from '@eng/contracts';
import { createTestHub, messageFrom, readAs, type TestHub } from '../test-hub';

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
    { id, name: 'Acme Corp', colour: 'indigo', archived: true, damaged: false },
    {
      id: expect.any(String),
      name: 'Side project',
      colour: 'teal',
      archived: false,
      damaged: false,
    },
  ]);
  const restored = await send('PATCH', path, { archived: false });
  expect((await readAs(changeWorkspaceRoute, restored)).archived).toBe(false);
  expect(await readdir(join(hub.folder, 'data/workspaces'))).toHaveLength(2);
});

test('names lose what could make them read as something else', async () => {
  expect((await createWorkspace('Ac\u202eme\u0007 \n Corp')).name).toBe('Acme Corp');
  const nothing = await send('POST', '/api/workspaces', { name: '\u202e', colour: 'teal' });
  expect(nothing.status).toBe(400);
  expect(await messageFrom(nothing)).toBe('Enter a name.');
  const { id } = await createWorkspace();
  await send('PATCH', `/api/workspaces/${id}`, { name: 'North\u2066wind' });
  const connection = { service: 'github', label: 'Wo\u202erk', token: 'ghp_x' };
  await send('POST', `/api/w/${id}/connections`, connection);
  const { workspaces } = await readAs(listWorkspacesRoute, await send('GET', '/api/workspaces'));
  expect(workspaces.map(({ name }) => name)).toContain('Northwind');
  const saved = await readAs(listConnectionsRoute, await send('GET', `/api/w/${id}/connections`));
  expect(saved.connections.map(({ label }) => label)).toEqual(['Work']);
});

test('a request without its data says so', async () => {
  const response = await send('POST', '/api/workspaces');
  expect(response.status).toBe(400);
  expect(await messageFrom(response)).toBe('This came without its data. Try again.');
});

test('an archived workspace refuses every change until it is restored', async () => {
  const { id } = await createWorkspace();
  const connections = `/api/w/${id}/connections`;
  const body = { service: 'gitlab', label: 'Work account', token: 'glpat-first' };
  await send('POST', connections, body);
  const [connection] = hub.storage.contexts.open(id).connections.list();
  await send('PATCH', `/api/workspaces/${id}`, { archived: true });

  const refused = [
    await send('PATCH', `/api/workspaces/${id}`, { name: 'Other' }),
    await send('POST', connections, { ...body, label: 'Second' }),
    await send('PUT', `${connections}/${connection?.id}/token`, { token: 'glpat-second' }),
    await send('DELETE', `${connections}/${connection?.id}`),
  ];
  expect(refused.map(({ status }) => status)).toEqual([409, 409, 409, 409]);
  expect((await send('GET', connections)).status).toBe(200);
  expect(hub.storage.contexts.open(id).audit.page({ size: 10 }).entries).toHaveLength(3);

  await send('PATCH', `/api/workspaces/${id}`, { archived: false });
  expect((await send('DELETE', `${connections}/${connection?.id}`)).status).toBe(200);
});

test.each([
  ['missing', (file: string) => rm(file)],
  ['emptied', (file: string) => truncate(file)],
  ['overwritten', (file: string) => Bun.write(file, 'not a database, '.repeat(100))],
])('a workspace whose database is %s is shown as damaged and not made again', async (_, harm) => {
  const { id } = await createWorkspace();
  const other = await createWorkspace('Side project');
  const folder = join(hub.folder, 'data/workspaces', id);
  const file = join(folder, 'workspace.sqlite');
  await hub.restart(async () => {
    await Bun.write(join(hub.folder, 'saved.sqlite'), Bun.file(file));
    await harm(file);
  });
  // SQLite removes these two by itself, some time after the database was closed.
  const isPassing = (name: string) => /-(wal|shm)$/.test(name);
  const look = async () => ({
    files: (await readdir(folder)).filter((name) => !isPassing(name)),
    content: (await Bun.file(file).exists()) ? await Bun.file(file).text() : null,
  });
  const before = await look();

  const { workspaces } = await readAs(listWorkspacesRoute, await send('GET', '/api/workspaces'));
  expect(workspaces.map(({ damaged }) => damaged)).toEqual([true, false]);
  const audit = await send('GET', `/api/w/${id}/audit`);
  expect(audit.status).toBe(500);
  expect(await messageFrom(audit)).toContain(`workspaces/${id}`);
  expect((await send('PATCH', `/api/workspaces/${id}`, { name: 'Other' })).status).toBe(500);
  expect((await send('GET', `/api/w/${other.id}/audit`)).status).toBe(200);
  expect(await look()).toEqual(before);

  await rename(join(hub.folder, 'saved.sqlite'), file);
  const restored = await readAs(listAuditRoute, await send('GET', `/api/w/${id}/audit`));
  expect(restored.entries).toHaveLength(1);
});

test('a database deleted while the hub runs is noticed', async () => {
  const { id } = await createWorkspace();
  await rm(join(hub.folder, 'data/workspaces', id), { recursive: true });
  expect((await send('GET', `/api/w/${id}/audit`)).status).toBe(500);
  expect(await readdir(join(hub.folder, 'data/workspaces'))).toEqual([]);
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
    email: null,
    lastCheck: null,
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

test('data that another program holds is said to be in use, soon, and saved afterwards', async () => {
  const { id } = await createWorkspace();
  const file = join(hub.folder, 'data/workspaces', id, 'workspace.sqlite');
  const other = new Database(file, { readwrite: true });
  other.run('BEGIN IMMEDIATE');
  const rule = { kind: 'rule', name: 'style', description: 'Be brief' };
  const startedAt = performance.now();
  const refused = await send('POST', `/api/w/${id}/library`, rule);
  expect(performance.now() - startedAt).toBeLessThan(1_500);
  expect(refused.status).toBe(502);
  expect(await messageFrom(refused)).toContain('Another program is using');
  // Reading goes on, as does everything elsewhere.
  expect((await send('GET', `/api/w/${id}/library`)).status).toBe(200);
  await createWorkspace('Another');
  other.run('ROLLBACK');
  other.close();
  expect((await send('POST', `/api/w/${id}/library`, rule)).status).toBe(200);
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

test('exports a workspace without credentials and imports it onto a fresh hub', async () => {
  const { id } = await createWorkspace('Work');
  const secretToken = 'glpat-never-exported-token';
  await send('POST', `/api/w/${id}/connections`, {
    service: 'gitlab',
    label: 'Work GitLab',
    token: secretToken,
  });
  await send('PUT', `/api/w/${id}/review-settings`, {
    tool: 'codex',
    choices: { codex: { model: 'gpt-5', effort: 'low' } },
  });
  await send('POST', `/api/w/${id}/library`, {
    kind: 'rule',
    name: 'naming',
    description: 'Use clear names.',
  });

  const exportedResponse = await send('GET', `/api/w/${id}/export`);
  expect(exportedResponse.status).toBe(200);
  const exportedText = await exportedResponse.clone().text();
  expect(exportedText).not.toContain(secretToken);
  const bundle = await readAs(exportWorkspaceRoute, exportedResponse);
  expect(bundle.reviewSettings).toEqual({
    tool: 'codex',
    choices: { codex: { model: 'gpt-5', effort: 'low' } },
  });

  // Import onto a completely fresh hub.
  const freshHub = await createTestHub();
  try {
    const freshSession = await freshHub.setUp();
    const importedResponse = await freshHub.request('POST', '/api/workspaces/import', {
      session: freshSession,
      body: { bundle },
    });
    expect(importedResponse.status).toBe(200);
    const imported = await readAs(importWorkspaceRoute, importedResponse);
    expect(imported).toMatchObject({ name: 'Work', colour: 'teal', archived: false });

    const connections = await readAs(
      listConnectionsRoute,
      await freshHub.request('GET', `/api/w/${imported.id}/connections`, { session: freshSession }),
    );
    expect(connections.connections).toEqual([
      expect.objectContaining({ label: 'Work GitLab', status: 'unreadable' }),
    ]);

    const settings = await readAs(
      readReviewSettingsRoute,
      await freshHub.request('GET', `/api/w/${imported.id}/review-settings`, {
        session: freshSession,
      }),
    );
    expect(settings).toEqual({
      tool: 'codex',
      choices: { codex: { model: 'gpt-5', effort: 'low' } },
    });
  } finally {
    await freshHub.close();
  }
});
