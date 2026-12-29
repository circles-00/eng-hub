import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { readdir, rename, rm, truncate } from 'node:fs/promises';
import { join } from 'node:path';
import {
  changeWorkspaceRoute,
  createWorkspaceRoute,
  defaultAgentDefaults,
  exportWorkspaceRoute,
  importWorkspaceRoute,
  listAuditRoute,
  listConnectionsRoute,
  listWorkspacesRoute,
  readReviewSettingsRoute,
  type Workspace,
} from '@eng/contracts';
import { fakeFingerprint } from '@eng/testing';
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

const id = (letter: string) => letter.repeat(12);

/** A file with one of everything that has an ID, a path or a name. */
function exportedFile() {
  const at = '2026-01-10T08:00:00.000Z';
  const files = [{ path: 'SKILL.md', content: 'Prefer clarity.', encoding: 'utf8' }];
  const calendar = {
    id: id('g'),
    provider: 'outlook',
    label: 'Meet\u202eings',
    refreshMinutes: 30,
  };
  const tracked = { ticketKey: 'WEB-1', ticketSummary: null, comment: '', site: null };
  const { prPolicy: _, ...agentDefaults } = defaultAgentDefaults;
  return {
    version: 1,
    exportedAt: at,
    workspace: { name: 'Wo\u202erk', colour: 'plum' },
    connections: [
      { id: id('a'), service: 'github', label: 'Git\u202eHub', address: null, email: null },
    ],
    projects: [
      {
        ...{ id: id('b'), connectionId: id('a'), service: 'github', repository: 'acme/web' },
        ...{ url: 'https://github.com/acme/web', baseBranch: 'main', jiraKeys: ['WEB'] },
        checkouts: { [id('c')]: '/home/sam/web' },
      },
    ],
    machines: [
      {
        ...{ id: id('c'), device: 'laptop', system: 'linux', ownClaude: true },
        login: { user: 'sam', hostKey: 'ssh-ed25519 AAAA', fingerprint: fakeFingerprint('laptop') },
      },
    ],
    library: [{ id: id('d'), kind: 'skill', name: 'release', files, changedAt: at }],
    sharedItemsOn: [id('e')],
    projectLibrary: [
      {
        ...{ id: id('f'), projectId: id('b'), kind: 'skill', name: 'release' },
        ...{ files, changedAt: at, isOff: false, replaces: true },
      },
    ],
    reviewSettings: null,
    agentSettings: { ...agentDefaults, prPolicy: 'auto_pr' },
    calendars: [{ ...calendar, host: 'outlook.office365.com', enabled: true }],
    timeEntries: [{ id: id('h'), ...tracked, day: '2026-01-10', seconds: 60 }],
    dayNotes: [
      {
        ...{ id: id('i'), kind: 'risk', text: 'Late', ticketKey: null, person: null },
        ...{ followUpDate: null, resolvedAt: null, createdAt: at },
      },
    ],
  };
}

const importFile = (bundle: unknown) => send('POST', '/api/workspaces/import', { bundle });

test('an import has plain names, and agents that only commit', async () => {
  const imported = await readAs(importWorkspaceRoute, await importFile(exportedFile()));
  expect(imported.name).toBe('Work');
  const workspace = hub.storage.contexts.open(imported.id);
  expect(workspace.connections.list()).toMatchObject([{ label: 'GitHub' }]);
  expect(workspace.calendars.list()).toMatchObject([{ label: 'Meetings', lastSync: null }]);
  expect(workspace.projects.list()).toHaveLength(1);
  expect(workspace.agentSettings.find('settings')).toMatchObject({ prPolicy: 'commit_only' });
});

test('a hostile import is refused and leaves nothing behind', async () => {
  const up = '../../../../tmp/x';
  type File = ReturnType<typeof exportedFile>;
  const change =
    <Name extends keyof File>(name: Name, more: object) =>
    (file: File) => {
      const [first] = file[name] as object[];
      return { ...file, [name]: [{ ...first, ...more }] };
    };
  const [connection] = exportedFile().connections;
  const [skill] = exportedFile().library;
  const [machine] = exportedFile().machines;
  const hostile: [string, (file: File) => unknown][] = [
    ['an ID that is a path', change('projects', { id: up })],
    ['an ID that is part of every object', change('machines', { id: '__proto__' })],
    ['a connection twice', (file) => ({ ...file, connections: [connection, connection] })],
    ['a project of nobody', change('projects', { connectionId: id('z') })],
    ['a script as an address', change('projects', { url: 'javascript:alert(1)' })],
    ['a checkout for no machine', change('projects', { checkouts: { [up]: '/home/sam' } })],
    ['a checkout with a line break', change('projects', { checkouts: { [id('c')]: '/a\nb' } })],
    ['a token sent elsewhere', change('connections', { address: 'https://evil.example' })],
    ['a name of nothing', change('connections', { label: '\u202e' })],
    ['a library name that is a path', change('library', { name: up })],
    ['a file outside its folder', change('library', { files: [{ ...skill?.files[0], path: up }] })],
    ['a project item elsewhere', change('projectLibrary', { projectId: up })],
    [
      'a host key of two lines',
      change('machines', {
        login: { ...machine?.login, hostKey: 'ssh-ed25519 AAAA\nevil ssh-ed25519 AAAA' },
      }),
    ],
    ['a machine that is an option', change('machines', { device: '-oProxyCommand=x' })],
    ['a calendar with an odd host', change('calendars', { host: 'a b' })],
    ['a calendar that never rests', change('calendars', { refreshMinutes: 0 })],
    [
      'a model that is an option',
      (file) => ({
        ...file,
        agentSettings: {
          ...file.agentSettings,
          choices: { claude: { model: '--dangerously', permissions: 'manual' } },
        },
      }),
    ],
    [
      'a mode without questions',
      (file) => ({
        ...file,
        agentSettings: {
          ...file.agentSettings,
          choices: { claude: { model: null, permissions: 'bypassPermissions' } },
        },
      }),
    ],
  ];
  for (const [what, spoil] of hostile) {
    expect([what, (await importFile(spoil(exportedFile()))).status]).toEqual([what, 400]);
  }
  expect(hub.storage.workspaces.list()).toEqual([]);
  expect(await readdir(join(hub.folder, 'data/workspaces')).catch(() => [])).toEqual([]);
});
