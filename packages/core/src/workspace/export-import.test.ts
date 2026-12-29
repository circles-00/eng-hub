import { expect, test } from 'bun:test';
import { defaultAgentDefaults, workspaceExportSchema } from '@eng/contracts';
import { createFakeClock, createFakeWorkspaceContexts, createFakeWorkspaces } from '@eng/testing';
import { readAgentDefaults } from '../agents/agent-settings';
import { listConnections, saveConnection } from './connections';
import { exportWorkspace, importWorkspace } from './export-import';
import { createWorkspace } from './workspaces';

test('exports a workspace without credentials and imports it cleanly on a fresh hub', () => {
  const clock = createFakeClock('2026-01-10T09:00:00.000Z');
  const sourceStores = {
    workspaces: createFakeWorkspaces(),
    contexts: createFakeWorkspaceContexts(clock),
  };

  const created = createWorkspace(sourceStores, { name: 'Work', colour: 'cobalt' });
  if (!created.ok) throw new Error('expected workspace');
  const source = sourceStores.contexts.open(created.value.id);

  const secretToken = 'ghp_super_secret_token_do_not_export';
  const savedConn = saveConnection(source, {
    service: 'github',
    label: 'GitHub Work',
    token: secretToken,
  });
  if (!savedConn.ok) throw new Error('expected connection');

  source.projects.save({
    id: 'proj-1',
    connectionId: savedConn.value.id,
    service: 'github',
    repository: 'acme/web',
    url: 'https://github.com/acme/web',
    baseBranch: 'main',
    jiraKeys: ['WEB'],
    checkouts: { 'mach-1': '/home/sam/web' },
  });
  source.machines.save({
    id: 'mach-1',
    device: 'laptop',
    system: 'linux',
    login: { user: 'sam', hostKey: 'ssh-ed25519 AAAA...', fingerprint: 'SHA256:abc' },
    ownClaude: true,
    check: null,
    library: null,
  });
  source.library.save({
    id: 'rule-1',
    kind: 'rule',
    name: 'code-style',
    files: [{ path: 'SKILL.md', content: 'Prefer clarity.', encoding: 'utf8' }],
    changedAt: '2026-01-10T08:00:00.000Z',
  });
  source.sharedItemsOn.save({ id: 'shared-1' });
  source.projectLibrary.save({
    ...{ id: 'own-1', projectId: 'proj-1', kind: 'rule', name: 'code-style' },
    files: [{ path: 'code-style.md', content: 'Prefer speed.', encoding: 'utf8' }],
    ...{ changedAt: '2026-01-10T08:00:00.000Z', isOff: false, replaces: true },
  });
  source.reviewSettings.save({
    id: 'settings',
    tool: 'codex',
    choices: { codex: { model: 'gpt-5', effort: 'high' } },
  });
  source.timeEntries.save({
    id: 'time-1',
    ticketKey: 'WEB-42',
    ticketSummary: 'Export feature',
    comment: 'Built export',
    site: null,
    day: '2026-01-10',
    seconds: 3600,
  });
  source.dayNotes.save({
    id: 'note-1',
    kind: 'waiting_on',
    text: 'API keys',
    ticketKey: 'WEB-42',
    person: 'Ana',
    followUpDate: '2026-01-12',
    resolvedAt: null,
    createdAt: '2026-01-10T08:30:00.000Z',
  });

  const bundle = exportWorkspace(source, { name: 'Work', colour: 'cobalt' }, clock);

  // Never contains any secret or token.
  const serialized = JSON.stringify(bundle);
  expect(serialized).not.toContain(secretToken);
  expect(bundle.reviewSettings).toEqual({
    tool: 'codex',
    choices: { codex: { model: 'gpt-5', effort: 'high' } },
  });
  expect(source.audit.page({ size: 5 }).entries[0]?.action).toBe('workspace_exported');

  // Import on a completely fresh hub.
  const destStores = {
    workspaces: createFakeWorkspaces(),
    contexts: createFakeWorkspaceContexts(clock),
  };
  const imported = importWorkspace(destStores, { bundle });
  expect(imported.ok).toBe(true);
  if (!imported.ok) return;

  expect(imported.value).toMatchObject({ name: 'Work', colour: 'cobalt', archived: false });
  const dest = destStores.contexts.open(imported.value.id);

  // Connections exist but have no secret, so status is 'unreadable' (needs token).
  expect(listConnections(dest)).toEqual([
    expect.objectContaining({
      id: savedConn.value.id,
      service: 'github',
      label: 'GitHub Work',
      status: 'unreadable',
    }),
  ]);
  expect(dest.secrets.read(savedConn.value.id)).toEqual({ ok: false, reason: 'missing' });
  expect(dest.projects.list()).toEqual(source.projects.list());
  expect(dest.machines.find('mach-1')).toMatchObject({
    device: 'laptop',
    ownClaude: true,
    check: null,
    library: null,
  });
  expect(dest.library.list()).toEqual(source.library.list());
  expect(dest.sharedItemsOn.list()).toEqual([{ id: 'shared-1' }]);
  expect(dest.projectLibrary.list()).toEqual(source.projectLibrary.list());
  expect(dest.projectLibrary.list()).toHaveLength(1);
  // One from before projects could differ is still taken.
  const { projectLibrary: _, ...older } = JSON.parse(serialized);
  expect(workspaceExportSchema.parse(older).projectLibrary).toEqual([]);
  expect(dest.reviewSettings.find('settings')).toEqual({
    id: 'settings',
    tool: 'codex',
    choices: { codex: { model: 'gpt-5', effort: 'high' } },
  });
  expect(dest.timeEntries.list()).toEqual(source.timeEntries.list());
  expect(dest.dayNotes.list()).toEqual(source.dayNotes.list());
  expect(dest.audit.page({ size: 5 }).entries[0]?.action).toBe('workspace_imported');
});

test('refuses importing when a workspace with the same name exists, unless renamed', () => {
  const clock = createFakeClock('2026-01-10T09:00:00.000Z');
  const stores = {
    workspaces: createFakeWorkspaces(),
    contexts: createFakeWorkspaceContexts(clock),
  };
  const created = createWorkspace(stores, { name: 'Work', colour: 'cobalt' });
  if (!created.ok) throw new Error('expected workspace');
  const bundle = exportWorkspace(
    stores.contexts.open(created.value.id),
    { name: 'Work', colour: 'cobalt' },
    clock,
  );

  const duplicate = importWorkspace(stores, { bundle });
  expect(duplicate.ok).toBe(false);
  if (!duplicate.ok) expect(duplicate.problem.code).toBe('conflict');

  const renamed = importWorkspace(stores, { bundle, name: 'Work copy', colour: 'teal' });
  expect(renamed.ok).toBe(true);
  if (renamed.ok) {
    expect(renamed.value.name).toBe('Work copy');
    expect(renamed.value.colour).toBe('teal');
  }
});

test('an imported workspace starts with agents that only commit, whatever the file says', () => {
  const clock = createFakeClock();
  const contexts = createFakeWorkspaceContexts(clock);
  const source = contexts.create('source');
  source.agentSettings.save({
    ...{ id: 'settings', ...defaultAgentDefaults },
    ...{ workMode: 'plan', prPolicy: 'auto_pr' },
  });
  const bundle = exportWorkspace(source, { name: 'Work', colour: 'cobalt' }, clock);
  expect(bundle.agentSettings).toMatchObject({ prPolicy: 'auto_pr' });

  const stores = { workspaces: createFakeWorkspaces(), contexts };
  const imported = importWorkspace(stores, { bundle });
  if (!imported.ok) throw new Error(imported.problem.message);
  expect(readAgentDefaults(contexts.open(imported.value.id))).toMatchObject({
    workMode: 'plan',
    prPolicy: 'commit_only',
  });

  const { prPolicy: _, ...without } = defaultAgentDefaults;
  for (const agentSettings of [without, { ...without, prPolicy: 'always' }]) {
    const file = workspaceExportSchema.parse({ ...bundle, agentSettings });
    expect(file.agentSettings?.prPolicy).toBe('commit_only');
  }
});
