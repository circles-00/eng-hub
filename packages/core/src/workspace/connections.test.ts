import { expect, test } from 'bun:test';
import {
  createFakeClock,
  createFakeForge,
  createFakeWorkspaceContexts,
  createForgeWorld,
} from '@eng/testing';
import { checkConnection } from '../reviews/account';
import { listConnections, removeConnection, replaceToken, saveConnection } from './connections';

const token = 'token-1234567890';

function openWorkspace() {
  return createFakeWorkspaceContexts(createFakeClock()).create('acme');
}

function save(workspace: ReturnType<typeof openWorkspace>, label = 'Work account') {
  const saved = saveConnection(workspace, { service: 'github', label, token });
  if (!saved.ok) throw new Error(saved.problem.message);
  return saved.value;
}

test('a connection is saved, replaced and removed without showing its token', () => {
  const workspace = openWorkspace();
  const connection = save(workspace);
  expect(connection).toEqual({
    id: connection.id,
    service: 'github',
    label: 'Work account',
    address: null,
    email: null,
    lastCheck: null,
    status: 'not_checked',
  });
  expect(listConnections(workspace)).toEqual([connection]);

  expect(replaceToken(workspace, connection.id, 'token-new')).toEqual({
    ok: true,
    value: connection,
  });
  expect(workspace.secrets.read(connection.id)).toEqual({ ok: true, secret: 'token-new' });

  expect(removeConnection(workspace, connection.id).ok).toBe(true);
  expect(listConnections(workspace)).toEqual([]);
  expect(workspace.secrets.read(connection.id)).toEqual({ ok: false, reason: 'missing' });

  const log = workspace.audit.page({ size: 10 }).entries;
  expect(log.map(({ action }) => action)).toEqual([
    'connection_removed',
    'connection_replaced',
    'connection_saved',
  ]);
  expect(JSON.stringify(log)).not.toContain('token-');
});

test('a check is remembered until the token is replaced', async () => {
  const clock = createFakeClock();
  const workspace = openWorkspace();
  const { id } = save(workspace);
  const world = createForgeWorld();
  const check = () => checkConnection(workspace, () => createFakeForge(world), id, clock);
  const at = clock.now().toISOString();

  expect(await check()).toEqual({ ok: true, value: { account: 'sam' } });
  expect(listConnections(workspace)).toMatchObject([
    { status: 'works', lastCheck: { at, account: 'sam' } },
  ]);
  world.outage = 'token_refused';
  expect((await check()).ok).toBe(false);
  expect(listConnections(workspace)).toMatchObject([
    { status: 'failed', lastCheck: { at, account: null } },
  ]);
  expect(replaceToken(workspace, id, 'token-new')).toMatchObject({
    value: { status: 'not_checked', lastCheck: null },
  });
  expect(listConnections(workspace)).toMatchObject([{ status: 'not_checked', lastCheck: null }]);

  // This answer is about a token that is gone by the time it comes.
  const slow = check();
  replaceToken(workspace, id, 'token-newer');
  await slow;
  expect(listConnections(workspace)).toMatchObject([{ status: 'not_checked' }]);
});

test('a connection whose token cannot be read says so', () => {
  const workspace = openWorkspace();
  const connection = save(workspace);
  workspace.secrets.remove(connection.id);
  expect(listConnections(workspace)).toEqual([{ ...connection, status: 'unreadable' }]);
});

test('a token pasted into the label is refused', () => {
  const workspace = openWorkspace();
  const label = `GitHub ${token}`;
  expect(saveConnection(workspace, { service: 'github', label, token }).ok).toBe(false);
  expect(workspace.audit.page({ size: 10 }).entries).toEqual([]);

  const { id } = save(workspace, 'Work token-new');
  expect(replaceToken(workspace, id, 'token-new').ok).toBe(false);
  expect(workspace.secrets.read(id)).toEqual({ ok: true, secret: token });
});

test('an unknown connection is neither replaced nor removed', () => {
  const workspace = openWorkspace();
  const missing = { ok: false, problem: { code: 'not_found' } };
  expect(replaceToken(workspace, 'nope', token)).toMatchObject(missing);
  expect(removeConnection(workspace, 'nope')).toMatchObject(missing);
  expect(workspace.secrets.read('nope').ok).toBe(false);
});

test('only a self-hosted GitLab or Jira has an address, and Jira requires email and address', () => {
  const workspace = openWorkspace();
  const address = 'https://gitlab.example.com';
  const connect = (service: 'github' | 'gitlab') =>
    saveConnection(workspace, { service, label: 'Work', token, address });
  expect(connect('gitlab')).toMatchObject({ value: { address, email: null } });
  expect(connect('github')).toMatchObject({ ok: false, problem: { code: 'invalid' } });
  expect(
    saveConnection(workspace, { service: 'github', label: 'Work', token, email: 'sam@acme.com' }),
  ).toMatchObject({ ok: false, problem: { code: 'invalid' } });

  const jiraSite = 'https://acme.atlassian.net';
  expect(saveConnection(workspace, { service: 'jira', label: 'Jira', token })).toMatchObject({
    ok: false,
    problem: { code: 'invalid' },
  });
  expect(
    saveConnection(workspace, { service: 'jira', label: 'Jira', token, address: jiraSite }),
  ).toMatchObject({ ok: false, problem: { code: 'invalid' } });
  expect(
    saveConnection(workspace, {
      service: 'jira',
      label: 'Acme Jira',
      token,
      address: jiraSite,
      email: 'sam@acme.com',
    }),
  ).toMatchObject({
    ok: true,
    value: { service: 'jira', address: jiraSite, email: 'sam@acme.com', status: 'not_checked' },
  });
});
