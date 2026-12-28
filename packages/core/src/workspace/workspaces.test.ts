import { expect, test } from 'bun:test';
import { createFakeClock, createFakeWorkspaceContexts, createFakeWorkspaces } from '@eng/testing';
import type { Result } from '../result';
import { changeWorkspace, createWorkspace } from './workspaces';

function createStores() {
  return {
    workspaces: createFakeWorkspaces(),
    contexts: createFakeWorkspaceContexts(createFakeClock()),
  };
}

function expectValue<Value>(result: Result<Value>): Value {
  if (!result.ok) throw new Error(result.problem.message);
  return result.value;
}

test('every change is in the log of that workspace', () => {
  const stores = createStores();
  const { id } = expectValue(createWorkspace(stores, { name: 'Acme', colour: 'teal' }));
  expectValue(createWorkspace(stores, { name: 'Side project', colour: 'cobalt' }));
  expectValue(changeWorkspace(stores, id, { name: 'Acme Corp', colour: 'plum' }));
  expectValue(changeWorkspace(stores, id, { archived: true }));
  expect(changeWorkspace(stores, id, { name: 'Other' }).ok).toBe(false);
  expect(expectValue(changeWorkspace(stores, id, { archived: false }))).toEqual({
    id,
    name: 'Acme Corp',
    colour: 'plum',
    archived: false,
    damaged: false,
  });

  const { entries } = stores.contexts.open(id).audit.page({ size: 10 });
  expect(entries.map(({ action, subject }) => [action, subject])).toEqual([
    ['workspace_restored', 'Acme Corp'],
    ['workspace_archived', 'Acme Corp'],
    ['workspace_recoloured', 'teal to plum'],
    ['workspace_renamed', 'Acme to Acme Corp'],
    ['workspace_created', 'Acme'],
  ]);
});

test('two workspaces never share a name', () => {
  const stores = createStores();
  const { id } = expectValue(createWorkspace(stores, { name: 'Acme', colour: 'teal' }));
  expectValue(createWorkspace(stores, { name: 'Side project', colour: 'cobalt' }));

  const refusal = { ok: false, problem: { code: 'conflict' } };
  expect(createWorkspace(stores, { name: 'ACME', colour: 'cobalt' })).toMatchObject(refusal);
  expect(changeWorkspace(stores, id, { name: 'side project' })).toMatchObject(refusal);
  expect(expectValue(changeWorkspace(stores, id, { name: 'ACME' })).name).toBe('ACME');
});

test('a workspace that does not exist cannot be changed', () => {
  expect(changeWorkspace(createStores(), 'nope', { name: 'Acme' })).toMatchObject({
    ok: false,
    problem: { code: 'not_found' },
  });
});
