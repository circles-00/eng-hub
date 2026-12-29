import { expect, test } from 'bun:test';
import type { LibraryKind, Project } from '@eng/contracts';
import {
  createFakeClock,
  createFakeMachines,
  createFakeWorkspaceContexts,
  fakeFingerprint,
} from '@eng/testing';
import { addMachine } from '../machines/machines';
import type { Result } from '../result';
import { removeProject } from '../reviews/projects';
import {
  createItem,
  itemsInUse,
  removeItem,
  saveItemFile,
  sharedLibrary,
  switchSharedItem,
  workspaceLibrary,
} from './items';
import {
  listProjectLibrary,
  projectLibrary,
  replaceInProject,
  switchInProject,
} from './project-library';
import { bringLibrary, currentLibrary, syncLibrary } from './sync';

async function setUp() {
  const clock = createFakeClock();
  const contexts = createFakeWorkspaceContexts(clock);
  const workspace = contexts.create('acme');
  const shared = sharedLibrary(contexts.create('shared').library);
  const { machines, device } = createFakeMachines(['laptop']);
  const services = {
    ...{ machines, clock, shared, isOnline: () => true, isClaudeTaken: () => false },
    currentLibrary: (_: unknown, project: string | null) =>
      currentLibrary(workspace, shared, project),
  };
  const login = { user: 'sam', fingerprint: fakeFingerprint('laptop') };
  const machine = unwrap(await addMachine(workspace, services, { device: 'laptop', login }));
  const addProject = (id: string): Project => {
    const project: Project = {
      ...{ id, connectionId: 'github', service: 'github', repository: `acme/${id}` },
      ...{ url: `https://github.com/acme/${id}`, baseBranch: 'main', jiraKeys: [] },
      checkouts: { [machine.id]: `/home/sam/${id}` },
    };
    workspace.projects.save(project);
    return project;
  };
  const [web, api] = [addProject('web'), addProject('api')];
  const own = workspaceLibrary(workspace);
  const ofWeb = projectLibrary(workspace, shared, web);
  const add = (
    library: typeof own,
    name: string,
    description: string,
    kind: LibraryKind = 'rule',
  ) => unwrap(createItem(library, clock, { kind, name, description }));
  /** The rules that reach the tools, by name. */
  const used = (project: Project | null) =>
    Object.fromEntries(
      itemsInUse(workspace, shared, project?.id ?? null).map(({ name, files }) => [
        name,
        files[0]?.content.trim(),
      ]),
    );
  const replace = (name: string, text: string, project = web) => {
    const named = { kind: 'rule', name } as const;
    const { id, changedAt } = unwrap(replaceInProject(workspace, shared, clock, project, named));
    const library = projectLibrary(workspace, shared, project);
    return unwrap(
      saveItemFile(library, clock, id, { path: `${name}.md`, text, basedOn: changedAt }),
    );
  };
  const turn = (name: string, on: boolean, project = web) =>
    switchInProject(workspace, shared, clock, project, { kind: 'rule', name, on });
  const list = (project = web) => listProjectLibrary(workspace, shared, project);
  const changesOf = (project = web) =>
    list(project).changes.map(({ name, change, insteadOf }) => [name, change, insteadOf]);
  const onLaptop = (folder: string, file = 'rules.md') => {
    const path = `.local/share/eng-system/acme/${folder}/${file}`;
    return new TextDecoder().decode(device('laptop').files.get(path));
  };
  return {
    ...{ clock, workspace, shared, services, machine, web, api, own, ofWeb, device },
    ...{ add, used, replace, turn, list, changesOf, onLaptop },
  };
}

function unwrap<Value>(result: Result<Value>): Value {
  if (!result.ok) throw new Error(result.problem.message);
  return result.value;
}

test('a project replaces, adds and leaves out, and follows its workspace in the rest', async () => {
  const { add, own, ofWeb, shared, workspace, used, replace, turn, web, api, list, changesOf } =
    await setUp();
  add(own, 'style', 'Be brief');
  const tests = add(own, 'tests', 'Test all');
  const everywhere = add(shared, 'everywhere', 'For all');
  switchSharedItem(workspace, shared, { itemId: everywhere.id, on: true });
  expect(used(web)).toEqual(used(null));
  expect(list().changes).toEqual([]);

  replace('everywhere', 'Not for web');
  add(ofWeb, 'web-only', 'Only here');
  expect(turn('style', false)).toMatchObject({ ok: true });
  const forWeb = { everywhere: 'Not for web', tests: 'Test all', 'web-only': 'Only here' };
  expect(used(web)).toEqual(forWeb);
  expect(changesOf()).toEqual([
    ['everywhere', 'replaced', 'workspace'],
    ['style', 'off', 'workspace'],
    ['web-only', 'added', null],
  ]);
  expect(list().inherited).toMatchObject([{ name: 'tests', shared: false }]);
  expect(list().changes[1]?.description).toBe('Be brief');
  const forOthers = { everywhere: 'For all', style: 'Be brief', tests: 'Test all' };
  expect(used(api)).toEqual(forOthers);
  expect(used(null)).toEqual(forOthers);

  // What it did not change is not a copy.
  const { clock } = await setUp();
  const change = { path: 'tests.md', text: 'Test less', basedOn: tests.changedAt };
  unwrap(saveItemFile(own, clock, tests.id, change));
  add(own, 'later', 'Added later');
  expect(used(web)).toEqual({ ...forWeb, tests: 'Test less', later: 'Added later' });
});

test('going back takes the version of the workspace as it is by then', async () => {
  const { add, own, ofWeb, used, replace, turn, web, clock, changesOf, workspace } = await setUp();
  const style = add(own, 'style', 'Be brief');
  const mine = replace('style', 'Be long');
  // Its text would be lost.
  expect(turn('style', false)).toMatchObject({ ok: false, problem: { code: 'conflict' } });
  const change = { path: 'style.md', text: 'Be briefer', basedOn: style.changedAt };
  unwrap(saveItemFile(own, clock, style.id, change));
  expect(used(web)).toEqual({ style: 'Be long' });
  unwrap(removeItem(ofWeb, mine.id));
  expect(used(web)).toEqual({ style: 'Be briefer' });

  unwrap(turn('style', false));
  expect(used(web)).toEqual({});
  // Writing one of that name is another way to have it again.
  unwrap(removeItem(ofWeb, add(ofWeb, 'style', 'Mine').id));
  expect(changesOf()).toEqual([]);
  expect(workspace.audit.page({ size: 4 }).entries).toMatchObject([
    { action: 'item_removed', subject: 'style in acme/web' },
    { action: 'item_added', subject: 'style in acme/web' },
    { action: 'project_item_off', subject: 'style in acme/web' },
    { action: 'item_removed', subject: 'style in acme/web' },
  ]);
});

test('what the workspace no longer has stays with the project that changed it', async () => {
  const { add, own, used, replace, turn, web, changesOf } = await setUp();
  const [style, tests] = [add(own, 'style', 'Be brief'), add(own, 'tests', 'Test all')];
  replace('style', 'Be long');
  unwrap(turn('tests', false));
  unwrap(removeItem(own, style.id));
  unwrap(removeItem(own, tests.id));
  // Renamed, as far as the workspace is concerned.
  add(own, 'writing', 'Be brief');
  expect(used(web)).toEqual({ style: 'Be long', writing: 'Be brief' });
  expect(changesOf()).toEqual([
    ['style', 'replaced', null],
    ['tests', 'off', null],
  ]);
  add(own, 'tests', 'Test all');
  expect(used(web)).not.toContainKey('tests');
  unwrap(turn('tests', true));
  expect(used(web)).toContainKey('tests');
});

test('a default rule is changed for one project, and is there again without the change', async () => {
  const { ofWeb, replace, changesOf, turn } = await setUp();
  const mine = replace('review', 'Only bugs');
  expect(changesOf()).toEqual([['review', 'replaced', 'default']]);
  unwrap(removeItem(ofWeb, mine.id));
  expect(changesOf()).toEqual([]);
  expect(turn('review', false)).toMatchObject({ problem: { code: 'not_found' } });
});

test('nothing of another project is reached through its ID, and a removed project leaves none', async () => {
  const { add, ofWeb, shared, workspace, web, api, machine, services } = await setUp();
  const item = add(ofWeb, 'web-only', 'Only here');
  const ofApi = projectLibrary(workspace, shared, api);
  expect(removeItem(ofApi, item.id)).toMatchObject({ problem: { code: 'not_found' } });
  unwrap(await bringLibrary(workspace, services, machine.id, web.id));
  unwrap(removeProject(workspace, web.id));
  expect(workspace.projectLibrary.list()).toEqual([]);
  expect(workspace.machines.find(machine.id)?.projectLibraries).toEqual({});
});

test('each project has a copy of its own on a machine, which others leave alone', async () => {
  const { add, own, replace, workspace, services, machine, web, api, onLaptop, device, clock } =
    await setUp();
  const style = add(own, 'style', 'Be brief');
  replace('style', 'Be long');
  unwrap(await bringLibrary(workspace, services, machine.id, web.id));
  const before = new Map(device('laptop').files);
  unwrap(await bringLibrary(workspace, services, machine.id, api.id));
  expect(onLaptop('library-web')).toContain('Be long');
  expect(onLaptop('library-web', 'AGENTS.md')).toContain('Be long');
  expect(onLaptop('library-api')).toContain('Be brief');

  const change = { path: 'style.md', text: 'Be briefer', basedOn: style.changedAt };
  unwrap(saveItemFile(own, clock, style.id, change));
  unwrap(await bringLibrary(workspace, services, machine.id, api.id));
  expect(onLaptop('library-api')).toContain('Be briefer');
  for (const [path, content] of before) expect(device('laptop').files.get(path)).toBe(content);

  // All copies count for how the machine is, and the user can bring them all up to date.
  add(own, 'tests', 'Test all');
  const synced = unwrap(await syncLibrary(workspace, services, machine.id));
  expect(synced.library?.current).toBe(true);
  for (const folder of ['library', 'library-web', 'library-api']) {
    expect(onLaptop(folder)).toContain('Test all');
  }
});
