import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  StoredAgentSettings,
  StoredMcpConnection,
  StoredProjectItem,
  StoredUserQuestion,
} from '@eng/core';
import {
  createFakeClock,
  testPasskeyRepository,
  testPasswordRepository,
  testRunningTimerRepository,
  testSessionRepository,
  testWorkspaceContexts,
  testWorkspaceRepository,
} from '@eng/testing';
import { openHubDatabase, openWorkspaceDatabases } from './index';
import { openDatabase } from './open-database';

let folder: string;
let toClose: { close(): void }[];
const key = randomBytes(32);
const clock = createFakeClock();

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'eng-db-'));
  toClose = [];
});

afterEach(async () => {
  for (const database of toClose) database.close();
  await rm(folder, { recursive: true });
});

function closing<Closable extends { close(): void }>(database: Closable): Closable {
  toClose.push(database);
  return database;
}

function close(database: { close(): void }) {
  toClose = toClose.filter((other) => other !== database);
  database.close();
}

const openHub = () => closing(openHubDatabase({ dataFolder: folder, clock }));
const openWorkspaces = (options = {}) =>
  closing(openWorkspaceDatabases({ dataFolder: folder, key, clock, ...options }));

testWorkspaceRepository(() => openHub().workspaces);
testPasswordRepository(() => openHub().login.passwords);
testSessionRepository(() => openHub().login.sessions);
testPasskeyRepository(() => openHub().login.passkeys);
testRunningTimerRepository(() => openHub().runningTimer);
testWorkspaceContexts((contextClock) => openWorkspaces({ clock: contextClock }));

test('what was saved is there after a restart', () => {
  const hub = openHub();
  hub.login.passwords.saveFirst('hash');
  close(hub);
  expect(openHub().login.passwords.read()).toBe('hash');

  const workspaces = openWorkspaces();
  workspaces.create('acme').secrets.save('a', 'token');
  close(workspaces);
  expect(openWorkspaces().open('acme').secrets.read('a')).toEqual({ ok: true, secret: 'token' });
});

test('a login step that fails halfway changes nothing', () => {
  const { login } = openHub();
  login.passwords.saveFirst('first');
  const change = () =>
    login.atomically(() => {
      login.passwords.replace('second');
      throw new Error('disk full');
    });
  expect(change).toThrow('disk full');
  expect(login.passwords.read()).toBe('first');
});

test('after closing, the database file alone holds everything', async () => {
  const hub = openHub();
  hub.login.passwords.saveFirst('hash');
  close(hub);
  await cp(join(folder, 'hub.sqlite'), join(folder, 'moved/hub.sqlite'));
  const moved = closing(openHubDatabase({ dataFolder: join(folder, 'moved'), clock }));
  expect(moved.login.passwords.read()).toBe('hash');
});

test('each workspace has its own file, and nobody else can read the folder', async () => {
  const workspaces = openWorkspaces();
  workspaces.create('acme');
  workspaces.create('side');
  expect((await readdir(join(folder, 'workspaces'))).sort()).toEqual(['acme', 'side']);
  const { mode } = await stat(join(folder, 'workspaces', 'acme'));
  expect(mode & 0o777).toBe(0o700);
});

test('an ID that is not one never becomes a path', () => {
  const workspaces = openWorkspaces();
  expect(() => workspaces.open('../../etc')).toThrow('Not a workspace ID');
  expect(() => workspaces.create('../../etc')).toThrow('Not a workspace ID');
});

test('a secret is encrypted on disk', async () => {
  const token = 'glpat-very-secret-token';
  const workspaces = openWorkspaces();
  workspaces.create('acme').secrets.save('a', token);
  for (const file of await readdir(join(folder, 'workspaces', 'acme'))) {
    const bytes = Buffer.from(await Bun.file(join(folder, 'workspaces', 'acme', file)).bytes());
    expect(bytes.includes(token)).toBe(false);
  }
});

test('a secret cannot be read with another key, or after moving to another workspace', async () => {
  const workspaces = openWorkspaces();
  workspaces.create('acme').secrets.save('a', 'token');
  close(workspaces);
  const unreadable = { ok: false, reason: 'unreadable' } as const;

  const otherKey = openWorkspaces({ key: randomBytes(32) });
  expect(otherKey.open('acme').secrets.read('a')).toEqual(unreadable);

  await cp(join(folder, 'workspaces', 'acme'), join(folder, 'workspaces', 'side'), {
    recursive: true,
  });
  expect(openWorkspaces().open('side').secrets.read('a')).toEqual(unreadable);
});

test('a key of the wrong length is refused', () => {
  expect(() => openWorkspaces({ key: randomBytes(16) })).toThrow('32 bytes');
});

/** Writes a migrations folder as drizzle-kit does. */
async function writeMigrations(name: string, statements: string[]) {
  const migrationsFolder = join(folder, name);
  const entries = statements.map((_, idx) => ({
    idx,
    version: '6',
    when: idx + 1,
    tag: `000${idx}`,
    breakpoints: true,
  }));
  await Bun.write(
    join(migrationsFolder, 'meta/_journal.json'),
    JSON.stringify({ version: '7', dialect: 'sqlite', entries }),
  );
  for (const [index, sql] of statements.entries()) {
    await Bun.write(join(migrationsFolder, `000${index}.sql`), sql);
  }
  return migrationsFolder;
}

const create = 'CREATE TABLE notes (body text NOT NULL)';
const backupsFolder = () => join(folder, 'backups');

function openNotes(migrationsFolder: string) {
  const file = join(folder, 'notes.sqlite');
  const db = openDatabase({
    file,
    create: true,
    migrationsFolder,
    backupsFolder: backupsFolder(),
    name: 'notes',
    clock,
  });
  return closing(db.$client);
}

test('a migration keeps the data, and the backup holds the state before it', async () => {
  const before = openNotes(await writeMigrations('v1', [create]));
  before.run("INSERT INTO notes VALUES ('keep me')");
  close(before);

  const v2 = await writeMigrations('v2', [create, 'ALTER TABLE notes ADD COLUMN pinned integer']);
  const after = openNotes(v2);
  expect(after.query('SELECT * FROM notes').all()).toEqual([{ body: 'keep me', pinned: null }]);
  close(after);
  openNotes(v2);

  const backups = await readdir(backupsFolder());
  expect(backups).toEqual(['notes-2026-01-05T09-00-00.000Z.sqlite']);
  const backup = closing(new Database(join(backupsFolder(), backups[0] ?? ''), { readonly: true }));
  expect(backup.query('SELECT * FROM notes').all()).toEqual([{ body: 'keep me' }]);
});

test('a migration that fails halfway changes nothing', async () => {
  const v1 = await writeMigrations('v1', [create]);
  openNotes(v1).run("INSERT INTO notes VALUES ('keep me')");
  const broken = await writeMigrations('v2', [
    create,
    'DELETE FROM notes;--> statement-breakpoint\nINSERT INTO nowhere VALUES (1)',
  ]);
  expect(() => openNotes(broken)).toThrow();
  expect(openNotes(v1).query('SELECT * FROM notes').all()).toEqual([{ body: 'keep me' }]);
});

test('a database from a newer hub is refused and left alone', async () => {
  const v1 = await writeMigrations('v1', [create]);
  openNotes(await writeMigrations('v2', [create, 'ALTER TABLE notes ADD COLUMN pinned integer']));
  expect(() => openNotes(v1)).toThrow('newer version of the hub');
});

/** A workspace as a hub before this migration left it. */
async function openBefore(tag: string) {
  const realMigrations = join(import.meta.dir, '../migrations/workspace');
  const journal = JSON.parse(await Bun.file(join(realMigrations, 'meta/_journal.json')).text()) as {
    version: string;
    dialect: string;
    entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[];
  };
  const earlier = join(folder, `before-${tag}`);
  const beforeEntries = journal.entries.slice(
    0,
    journal.entries.findIndex((entry) => entry.tag === tag),
  );
  await Bun.write(
    join(earlier, 'meta/_journal.json'),
    JSON.stringify({ ...journal, entries: beforeEntries }),
  );
  for (const each of beforeEntries) {
    await cp(join(realMigrations, `${each.tag}.sql`), join(earlier, `${each.tag}.sql`));
  }

  return openDatabase({
    file: join(folder, 'workspaces/acme/workspace.sqlite'),
    create: true,
    migrationsFolder: earlier,
    backupsFolder: backupsFolder(),
    name: 'workspace-acme',
    clock,
  });
}

test('0008_review_tools migrates older Claude reviews without losing them', async () => {
  const oldDb = await openBefore('0008_review_tools');
  const legacyReview = {
    id: 'old-rev',
    changeId: 'ch-1',
    commit: 'a'.repeat(40),
    machineId: 'm1',
    machineName: 'laptop',
    state: 'finished',
    steps: [],
    progress: null,
    summary: 'Old Claude review.',
    verdict: 'approve',
    ticketCoverage: null,
    unreadTicket: null,
    findingsAdded: 0,
    findingsSuppressed: 0,
    findingsKnown: 0,
    unreadable: 0,
    problem: null,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:01:00.000Z',
    sessionId: 'sess-old',
    checkoutFolder: '/home/sam/web',
  };
  oldDb.$client.run('INSERT INTO ai_reviews (id, change_id, item) VALUES (?, ?, ?)', [
    legacyReview.id,
    legacyReview.changeId,
    JSON.stringify(legacyReview),
  ]);
  oldDb.$client.close();

  const migrated = openWorkspaces().open('acme');
  const review = migrated.aiReviews.find('old-rev');
  expect(review).toMatchObject({
    id: 'old-rev',
    summary: 'Old Claude review.',
    tool: 'claude',
    model: null,
    effort: null,
    notGiven: [],
    sessionId: 'sess-old',
  });
  migrated.reviewSettings.save({ id: 'settings', tool: 'codex', choices: {} });
  expect(migrated.reviewSettings.find('settings')?.tool).toBe('codex');
});

test('0009_agent_tools keeps every agent, and says which may still run out of sight', async () => {
  const oldDb = await openBefore('0009_agent_tools');
  const seen = { activity: 'working', turn: 4, doing: 'Fixing' };
  for (const [id, phase] of [
    ['running', 'running'],
    ['stopped', 'stopped'],
  ] as const) {
    const agent = { id, title: 'Fix it', conversation: `c-${id}`, phase, step: null, seen };
    oldDb.$client.run('INSERT INTO agents (id, item) VALUES (?, ?)', [
      id,
      JSON.stringify({ ...agent, problem: null, unread: true }),
    ]);
  }
  oldDb.$client.close();

  const { agents } = openWorkspaces().open('acme');
  expect(agents.find('stopped')).toMatchObject({
    ...{ title: 'Fix it', tool: 'claude', model: null, conversation: 'c-stopped' },
    ...{ phase: 'stopped', startedEarlier: false, problem: null, unread: true },
  });
  expect(agents.find('running')).toMatchObject({
    ...{ title: 'Fix it', tool: 'claude', model: null, conversation: 'c-running' },
    ...{ phase: 'stopped', startedEarlier: true, seen: null, unread: false },
    problem: expect.stringContaining('may still be at work'),
  });
});

test('0011_project_library keeps what a workspace has, and lets its projects differ', async () => {
  const oldDb = await openBefore('0011_project_library');
  const rule = { id: 'r', kind: 'rule', name: 'style', changedAt: '2026-01-01T00:00:00.000Z' };
  const rows = {
    library: { ...rule, files: [{ path: 'style.md', content: 'Be brief', encoding: 'utf8' }] },
    projects: { id: 'web', repository: 'acme/web', checkouts: { m: '/home/sam/web' } },
    machines: { id: 'm', device: 'laptop', library: { at: rule.changedAt, fingerprint: 'f' } },
    agents: { id: 'a', title: 'Fix it', repository: 'acme/web', phase: 'running' },
    shared_items_on: { id: 'shared' },
  };
  for (const [table, item] of Object.entries(rows)) {
    const values = [item.id, JSON.stringify(item)];
    oldDb.$client.run(`INSERT INTO ${table} (id, item) VALUES (?, ?)`, values);
  }
  oldDb.$client.close();

  const workspace = openWorkspaces().open('acme');
  const { library, projects, machines, agents, sharedItemsOn, projectLibrary } = workspace;
  const kept = [library, projects, machines, agents, sharedItemsOn].map((each) => each.list());
  expect(kept as unknown[]).toEqual(Object.values(rows).map((item) => [item]));
  expect(projectLibrary.list()).toEqual([]);
  const own: StoredProjectItem = {
    ...{ ...rule, kind: 'rule', projectId: 'web' },
    ...{ files: [], isOff: true, replaces: true },
  };
  projectLibrary.save(own);
  expect(projectLibrary.find('r')).toEqual(own);
});

test('0012_mcp_connections adds a place for them, and keeps the rest', async () => {
  const oldDb = await openBefore('0012_mcp_connections');
  const machine = JSON.stringify({ id: 'm', device: 'laptop' });
  oldDb.$client.run('INSERT INTO machines (id, item) VALUES (?, ?)', ['m', machine]);
  oldDb.$client.close();

  const { machines, mcpConnections } = openWorkspaces().open('acme');
  expect(machines.list()).toMatchObject([{ id: 'm', device: 'laptop' }]);
  expect(mcpConnections.list()).toEqual([]);
  const connection: StoredMcpConnection = {
    ...{ id: 'c', name: 'Laptop', tokenHash: 'hash', agentId: null },
    ...{ createdAt: '2026-01-05T09:00:00.000Z', lastUsedAt: null },
  };
  mcpConnections.save(connection);
  expect(mcpConnections.list()).toEqual([connection]);
});

test('0013_user_questions adds a place for them, and keeps the rest', async () => {
  const oldDb = await openBefore('0013_user_questions');
  const connection = JSON.stringify({ id: 'c', name: 'Laptop' });
  oldDb.$client.run('INSERT INTO mcp_connections (id, item) VALUES (?, ?)', ['c', connection]);
  oldDb.$client.close();

  const { mcpConnections, userQuestions } = openWorkspaces().open('acme');
  expect(mcpConnections.list()).toMatchObject([{ id: 'c', name: 'Laptop' }]);
  expect(userQuestions.list()).toEqual([]);
  const question: StoredUserQuestion = {
    ...{ id: 'q', connectionId: 'c', agentId: null, askedBy: 'Laptop', text: 'Which?' },
    ...{ choices: ['A'], askedAt: '2026-01-05T09:00:00.000Z', state: 'answered', answer: 'A' },
  };
  userQuestions.save(question);
  expect(userQuestions.list()).toEqual([question]);
});

test('0014_settings_usage_calendars adds places for agent settings, usage and calendars, and keeps the rest', async () => {
  const oldDb = await openBefore('0014_settings_usage_calendars');
  const question = JSON.stringify({ id: 'q', text: 'Which?' });
  oldDb.$client.run('INSERT INTO user_questions (id, item) VALUES (?, ?)', ['q', question]);
  oldDb.$client.close();

  const { userQuestions, agentSettings, toolUsage, calendars, calendarEvents } =
    openWorkspaces().open('acme');
  expect(userQuestions.list()).toMatchObject([{ id: 'q', text: 'Which?' }]);
  expect(agentSettings.list()).toEqual([]);
  expect(toolUsage.list()).toEqual([]);
  expect(calendars.list()).toEqual([]);
  expect(calendarEvents.list()).toEqual([]);
  const settings: StoredAgentSettings = {
    id: 'settings',
    locationMode: 'directory',
    defaultDirectory: '~/CodingProjects',
    defaultWorktree: true,
    workMode: 'work',
    prPolicy: 'commit_only',
    tool: 'claude',
    choices: {},
  };
  agentSettings.save(settings);
  expect(agentSettings.list()).toEqual([settings]);
});
