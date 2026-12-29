import { expect, test } from 'bun:test';
import { createFakeClock, createFakeWorkspaceContexts, createFakeWorkspaces } from '@eng/testing';
import type { StoredAgent } from '../ports/records';
import { exportWorkspace } from '../workspace/export-import';
import { createWorkspace } from '../workspace/workspaces';
import {
  addMcpConnection,
  listMcpConnections,
  openMcpAccess,
  removeMcpConnection,
  renewAgentToken,
} from './connections';

function setUp() {
  const clock = createFakeClock('2026-01-05T09:00:00.000Z');
  const stores = {
    workspaces: createFakeWorkspaces(),
    contexts: createFakeWorkspaceContexts(clock),
    clock,
  };
  const make = (name: string) => {
    const created = createWorkspace(stores, { name, colour: 'teal' });
    if (!created.ok) throw new Error(created.problem.message);
    return stores.contexts.open(created.value.id);
  };
  return { clock, stores, acme: make('Acme'), side: make('Side') };
}

function add(...input: Parameters<typeof addMcpConnection>) {
  const added = addMcpConnection(...input);
  if (!added.ok) throw new Error(added.problem.message);
  return added.value;
}

test('a token opens its own workspace, and only its hash is kept', () => {
  const { stores, clock, acme, side } = setUp();
  const { token, connection } = add(acme, clock, 'Laptop');
  expect(openMcpAccess(stores, token)).toMatchObject({ name: 'Laptop', archived: false });
  expect(openMcpAccess(stores, token)?.workspace.id).toBe(acme.id);
  expect(JSON.stringify([acme.mcpConnections.list(), acme.audit.page({ size: 9 })])).not.toContain(
    token.slice(-43),
  );
  expect(Object.keys(connection).sort()).toEqual(['createdAt', 'id', 'lastUsedAt', 'name']);

  // The same secret for another workspace, and everything that is not a token at all.
  const wrong = [token.replace(acme.id, side.id), token.replace(acme.id, 'nope'), `${token}x`];
  for (const other of [...wrong, token.slice(0, -1), '', 'eng__', '../..']) {
    expect(openMcpAccess(stores, other)).toBeUndefined();
  }
});

test('says when each was last used, and a revoked one stops working at once', () => {
  const { stores, clock, acme, side } = setUp();
  const { token, connection } = add(acme, clock, 'Laptop');
  expect(listMcpConnections(acme)).toMatchObject([{ name: 'Laptop', lastUsedAt: null }]);
  clock.advance(1_000);
  openMcpAccess(stores, token);
  clock.advance(1_000);
  openMcpAccess(stores, token);
  expect(listMcpConnections(acme)[0]?.lastUsedAt).toBe('2026-01-05T09:00:01.000Z');
  clock.advance(60_000);
  openMcpAccess(stores, token);
  expect(listMcpConnections(acme)[0]?.lastUsedAt).toBe('2026-01-05T09:01:02.000Z');

  expect(addMcpConnection(acme, clock, 'laptop')).toMatchObject({ ok: false });
  expect(removeMcpConnection(side, connection.id)).toMatchObject({ ok: false });
  expect(removeMcpConnection(acme, connection.id).ok).toBe(true);
  expect(openMcpAccess(stores, token)).toBeUndefined();
  expect(acme.audit.page({ size: 2 }).entries.map(({ action }) => action)).toEqual([
    'terminal_revoked',
    'terminal_connected',
  ]);
});

test('the token of an agent works only while the agent does, and until the next one', () => {
  const { stores, clock, acme } = setUp();
  const agent = { id: 'a1', title: 'Fix it', phase: 'starting' } as StoredAgent;
  acme.agents.save(agent);
  const first = renewAgentToken(acme, clock, agent);
  expect(openMcpAccess(stores, first)?.name).toBe('Agent Fix it');
  expect(listMcpConnections(acme)).toEqual([]);

  acme.agents.save({ ...agent, phase: 'stopped' });
  expect(openMcpAccess(stores, first)).toBeUndefined();
  acme.agents.save({ ...agent, phase: 'running' });
  const second = renewAgentToken(acme, clock, agent);
  expect(openMcpAccess(stores, first)).toBeUndefined();
  expect(openMcpAccess(stores, second)).toBeDefined();
  acme.agents.remove('a1');
  expect(openMcpAccess(stores, second)).toBeUndefined();
});

test('an export has no connection in it', () => {
  const { clock, acme } = setUp();
  add(acme, clock, 'My laptop');
  const bundle = exportWorkspace(acme, { name: 'Acme', colour: 'teal' }, clock);
  expect(JSON.stringify(bundle)).not.toContain('My laptop');
});
