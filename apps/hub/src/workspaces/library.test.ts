import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  createWorkspaceRoute,
  importSkillRoute,
  type LibraryItemDetail,
  type LibraryKind,
  listAuditRoute,
  listLibraryRoute,
  sharedItemRoutes,
  syncLibraryRoute,
  workspaceItemRoutes,
} from '@eng/contracts';
import { createFakeMachines, fakeFingerprint } from '@eng/testing';
import { createTestHub, messageFrom, readAs, type TestHub } from '../test-hub';

let hub: TestHub;
let network: ReturnType<typeof createFakeMachines>;
let session: string;
let work: string;
const shared = '/api/shared-library';

beforeEach(async () => {
  network = createFakeMachines(['laptop']);
  hub = await createTestHub({ machines: network.machines });
  session = await hub.setUp();
  work = await createWorkspace('Work');
});

afterEach(() => hub.close());

async function createWorkspace(name: string): Promise<string> {
  const body = { name, colour: 'teal' };
  const created = await hub.request('POST', '/api/workspaces', { session, body });
  return `/api/w/${(await readAs(createWorkspaceRoute, created)).id}`;
}

const send = (method: string, path: string, body?: unknown) =>
  hub.request(method, path, { session, body });

async function create(library: string, kind: LibraryKind, name: string) {
  const response = await send('POST', library, { kind, name, description: `About ${name}` });
  return readAs(workspaceItemRoutes.create, response);
}

const save = (library: string, item: LibraryItemDetail, path: string, text: string) =>
  send('PUT', `${library}/${item.id}/file`, { path, text, basedOn: item.changedAt });

const remove = (library: string, { id, changedAt }: LibraryItemDetail) =>
  send('DELETE', `${library}/${id}?basedOn=${encodeURIComponent(changedAt)}`);

const switchOn = (itemId: string, on = true, workspace = work) =>
  send('PUT', `${workspace}/shared-library`, { itemId, on });

const list = async (workspace = work) =>
  readAs(listLibraryRoute, await send('GET', `${workspace}/library`));

async function addLaptop(workspace = work): Promise<string> {
  const login = { user: 'sam', fingerprint: fakeFingerprint('laptop') };
  const response = await send('POST', `${workspace}/machines`, { device: 'laptop', login });
  return `${workspace}/machines/${JSON.parse(await response.text()).id}`;
}

const sync = async (machine: string) =>
  readAs(syncLibraryRoute, await send('PUT', `${machine}/library`));

/** What the laptop has of a workspace's library. */
function onLaptop(workspace = work) {
  const start = `.local/share/eng-system/${workspace.split('/').at(-1)}/library/`;
  return Object.fromEntries(
    [...network.device('laptop').files]
      .filter(([path]) => path.startsWith(start))
      .map(([path, content]) => [path.slice(start.length), new TextDecoder().decode(content)]),
  );
}

test('a new item starts with what its kind needs', async () => {
  const skill = await create(`${work}/library`, 'skill', 'review');
  expect(skill).toMatchObject({ kind: 'skill', name: 'review', description: 'About review' });
  expect(skill.files.map(({ path }) => path)).toEqual(['SKILL.md']);
  expect(skill.files[0]?.text).toStartWith('---\nname: review\ndescription: "About review"\n---\n');
  const again = await send('POST', `${work}/library`, {
    kind: 'skill',
    name: 'review',
    description: 'Another',
  });
  expect(again.status).toBe(409);
  // A rule may have the name of a skill.
  await create(`${work}/library`, 'rule', 'review');
  expect((await list()).items).toHaveLength(2);
});

test.each(['../x', 'a/../../x', '/etc/passwd', 'a//b', './a', 'a\\b', 'a\nb'])(
  '%j is not a place for a file',
  async (path) => {
    const skill = await create(`${work}/library`, 'skill', 'review');
    expect((await save(`${work}/library`, skill, path, 'x')).status).toBe(400);
  },
);

test.each(['../x', 'A', 'a b', '-a', ''])('%j is not a name', async (name) => {
  const response = await send('POST', `${work}/library`, {
    kind: 'rule',
    name,
    description: 'x',
  });
  expect(response.status).toBe(400);
});

test('a change based on an old version is refused, so nothing is lost', async () => {
  const skill = await create(`${work}/library`, 'skill', 'review');
  const library = `${work}/library`;
  const changed = await readAs(
    workspaceItemRoutes.saveFile,
    await save(library, skill, 'notes/a.md', 'first'),
  );
  expect(changed.files.map(({ path }) => path)).toEqual(['SKILL.md', 'notes/a.md']);
  expect((await save(library, skill, 'notes/a.md', 'second')).status).toBe(409);
  expect((await save(library, changed, 'notes/a.md', 'second')).status).toBe(200);
  const refused = await remove(library, changed);
  expect(refused.status).toBe(409);
  expect(await messageFrom(refused)).toContain('Nothing was deleted');
  expect((await list()).items).toHaveLength(1);
});

test('the main file stays, and only skills have others', async () => {
  const library = `${work}/library`;
  const skill = await create(library, 'skill', 'review');
  expect((await send('DELETE', `${library}/${skill.id}/file?path=SKILL.md`)).status).toBe(400);
  const rule = await create(library, 'rule', 'style');
  expect((await save(library, rule, 'other.md', 'x')).status).toBe(400);
  const agent = await create(library, 'agent', 'tester');
  const unusable = await save(library, agent, 'tester.md', 'No name and description');
  expect(unusable.status).toBe(400);
  expect(await messageFrom(unusable)).toContain('starts with its name and description');
});

test('a shared item reaches only the workspaces that switched it on', async () => {
  const side = await createWorkspace('Side');
  const item = await readAs(
    sharedItemRoutes.create,
    await send('POST', shared, { kind: 'rule', name: 'style', description: 'Be brief' }),
  );
  const [atWork, atSide] = [await addLaptop(), await addLaptop(side)];
  expect((await switchOn(item.id)).status).toBe(200);
  await sync(atWork);
  await sync(atSide);
  expect(onLaptop()['rules.md']).toContain('Be brief');
  expect(onLaptop(side)['rules.md']).toBe('');
  expect((await list(side)).shared).toMatchObject([{ on: false, replaced: false }]);

  await create(`${work}/library`, 'rule', 'style');
  expect((await list()).shared).toMatchObject([{ on: true, replaced: true }]);
  await sync(atWork);
  expect(onLaptop()['rules.md']).toContain('About style');
  expect(onLaptop()['rules.md']).not.toContain('Be brief');
});

test('what is done to a shared item is in the audit log of each workspace', async () => {
  const side = await createWorkspace('Side');
  const item = await create(shared, 'rule', 'style');
  const changed = await readAs(
    sharedItemRoutes.saveFile,
    await save(shared, item, 'style.md', 'Be brief'),
  );
  expect((await save(shared, item, 'style.md', 'Refused')).status).toBe(409);
  await remove(shared, changed);
  for (const workspace of [work, side]) {
    const { entries } = await readAs(listAuditRoute, await send('GET', `${workspace}/audit`));
    expect(entries.slice(0, 4).map(({ action, subject }) => [action, subject])).toEqual([
      ['item_removed', 'style, shared by all workspaces'],
      ['item_changed', 'style, shared by all workspaces'],
      ['item_added', 'style, shared by all workspaces'],
      ['workspace_created', expect.any(String)],
    ]);
  }
});

test('a machine gets a plugin folder, and shows when it is behind', async () => {
  const library = `${work}/library`;
  const skill = await create(library, 'skill', 'review');
  await create(library, 'agent', 'tester');
  const machine = await addLaptop();
  expect((await sync(machine)).library?.current).toBe(true);
  expect(Object.keys(onLaptop()).sort()).toEqual([
    '.claude-plugin/plugin.json',
    'AGENTS.md',
    'agents/tester.md',
    'rules.md',
    'skills/review/SKILL.md',
  ]);
  expect((await send('DELETE', `${library}/${skill.id}`)).status).toBe(400);
  await remove(library, skill);
  const listed = JSON.parse(await (await send('GET', `${work}/machines`)).text());
  expect(listed.machines[0].library.current).toBe(false);
  await sync(machine);
  expect(Object.keys(onLaptop())).not.toContain('skills/review/SKILL.md');
  // The user's own settings on that machine are nobody's business.
  const outside = [...network.device('laptop').files.keys()].filter(
    (path) => !path.startsWith('.local/share/eng-system/'),
  );
  expect(outside).toEqual([]);
});

test('a machine that sleeps says so, and keeps what it had', async () => {
  const machine = await addLaptop();
  await sync(machine);
  const before = onLaptop();
  await create(`${work}/library`, 'rule', 'style');
  network.device('laptop').awake = false;
  expect((await send('PUT', `${machine}/library`)).status).toBe(502);
  expect(onLaptop()).toEqual(before);
});

test('a skill is copied from a machine as it is, without its links', async () => {
  const { files, links } = network.device('laptop');
  const picture = new Uint8Array([0, 255, 1, 254]);
  files.set('.claude/skills/My Review/SKILL.md', new TextEncoder().encode('Review well'));
  files.set('.claude/skills/My Review/a.png', picture);
  links.push('.claude/skills/My Review/secrets');
  const machine = await addLaptop();
  const machineId = machine.split('/').at(-1);
  const found = JSON.parse(
    await (await send('GET', `${machine}/skills?folder=~/.claude/skills`)).text(),
  );
  const [folder] = found.skills;
  const bring = (to: string) => send('POST', `${work}/library-import`, { machineId, folder, to });

  const { item, leftOut } = await readAs(importSkillRoute, await bring('workspace'));
  expect(leftOut).toBe(1);
  expect(item).toMatchObject({
    name: 'my-review',
    files: [{ text: 'Review well' }, { text: null }],
  });
  expect((await bring('workspace')).status).toBe(409);
  expect((await bring('shared')).status).toBe(200);

  await sync(machine);
  const id = work.split('/').at(-1);
  expect(files.get(`.local/share/eng-system/${id}/library/skills/my-review/a.png`)).toEqual(
    picture,
  );
  const { entries } = await readAs(listAuditRoute, await send('GET', `${work}/audit`));
  expect(entries.map(({ action }) => action)).toContain('skill_imported');
});

test('a folder that is no skill, or too large, is refused', async () => {
  const machineId = (await addLaptop()).split('/').at(-1);
  const { files } = network.device('laptop');
  files.set('notes/a.md', new TextEncoder().encode('x'));
  files.set('big/SKILL.md', new Uint8Array(1_000_001));
  const bring = (folder: string) =>
    send('POST', `${work}/library-import`, { machineId, folder, to: 'workspace' });
  expect(await messageFrom(await bring('~/notes'))).toContain('not a skill');
  expect(await messageFrom(await bring('~/big'))).toContain('too large');
  expect((await list()).items).toEqual([]);
});

test('refuses conflicting skill file paths like SKILL.md/x or a and a/b on save and import', async () => {
  const library = `${work}/library`;
  const skill = await create(library, 'skill', 'review');
  // SKILL.md/... is refused
  expect((await save(library, skill, 'SKILL.md/x', 'nope')).status).toBe(400);

  // Saving a then a/b is refused
  const withA = await readAs(workspaceItemRoutes.saveFile, await save(library, skill, 'a', 'one'));
  expect((await save(library, withA, 'a/b', 'two')).status).toBe(400);

  // Saving dir/b then dir is refused
  const withDirB = await readAs(
    workspaceItemRoutes.saveFile,
    await save(library, withA, 'dir/b', 'nested'),
  );
  expect((await save(library, withDirB, 'dir', 'conflict')).status).toBe(400);

  // Importing a skill with conflicting paths (SKILL.md + SKILL.md/x, or a + a/b) is refused
  const machineId = (await addLaptop()).split('/').at(-1);
  const { files } = network.device('laptop');
  files.set('bad-skill/SKILL.md', new TextEncoder().encode('ok'));
  files.set('bad-skill/SKILL.md/x', new TextEncoder().encode('conflict'));
  const imported1 = await send('POST', `${work}/library-import`, {
    machineId,
    folder: '~/bad-skill',
    to: 'workspace',
  });
  expect(imported1.status).toBe(400);

  files.set('bad-skill-2/SKILL.md', new TextEncoder().encode('ok'));
  files.set('bad-skill-2/a', new TextEncoder().encode('file'));
  files.set('bad-skill-2/a/b', new TextEncoder().encode('child'));
  const imported2 = await send('POST', `${work}/library-import`, {
    machineId,
    folder: '~/bad-skill-2',
    to: 'workspace',
  });
  expect(imported2.status).toBe(400);
});

test('serializes concurrent sync calls for the same workspace and machine', async () => {
  const machine = await addLaptop();
  await create(`${work}/library`, 'rule', 'style');

  const originalWrite = network.machines.executor.writeFolder;
  let inFlight = 0;
  let maxInFlight = 0;
  network.machines.executor.writeFolder = async (m, place, files) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await Bun.sleep(10);
    try {
      return await originalWrite(m, place, files);
    } finally {
      inFlight -= 1;
    }
  };

  const responses = await Promise.all(
    Array.from({ length: 12 }, () => send('PUT', `${machine}/library`)),
  );
  expect(responses.every((r) => r.status === 200)).toBe(true);
  expect(maxInFlight).toBe(1);
});

test('audits failed library syncs and failed skill imports without secrets', async () => {
  const machine = await addLaptop();
  const machineId = machine.split('/').at(-1);
  network.device('laptop').awake = false;
  expect((await send('PUT', `${machine}/library`)).status).toBe(502);
  expect(
    (
      await send('POST', `${work}/library-import`, {
        machineId,
        folder: '~/.claude/skills/review',
        to: 'workspace',
      })
    ).status,
  ).toBe(502);

  network.device('laptop').awake = true;
  network.device('laptop').files.set('empty-skill/notes.md', new TextEncoder().encode('x'));
  expect(
    (
      await send('POST', `${work}/library-import`, {
        machineId,
        folder: '~/empty-skill',
        to: 'workspace',
      })
    ).status,
  ).toBe(400);

  const { entries } = await readAs(listAuditRoute, await send('GET', `${work}/audit`));
  const actions: string[] = entries.map(({ action }) => action);
  expect(actions).toContain('library_not_synced');
  expect(actions.filter((a) => a === 'skill_not_imported')).toHaveLength(2);
});
