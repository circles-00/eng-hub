import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  addMachineRoute,
  addProjectRoute,
  changeProjectRoute,
  createWorkspaceRoute,
  findRepositoriesRoute,
  listProjectsRoute,
  listRepositoriesRoute,
  type Project,
  saveConnectionRoute,
  setCheckoutRoute,
} from '@eng/contracts';
import {
  createFakeForge,
  createFakeMachines,
  createForgeWorld,
  fakeFingerprint,
} from '@eng/testing';
import { createTestHub, messageFrom, readAs, type TestHub } from '../test-hub';

const world = createForgeWorld();
world.repositories.set('acme/api', { defaultBranch: 'main', files: new Map() });

let hub: TestHub;
let network: ReturnType<typeof createFakeMachines>;
let session: string;
let work: string;
let machineId: string;
let project: Project;

const send = (method: string, path: string, body?: unknown) =>
  hub.request(method, `${work}${path}`, { session, body });

beforeEach(async () => {
  network = createFakeMachines(['laptop']);
  network.device('laptop').repositories = [
    { path: '/home/sam/code/web', remote: 'git@forge.example:Acme/web.git', branch: 'main' },
    {
      path: '/home/sam/code/api',
      remote: 'https://sam:hunter2@gitlab.example.com/acme/api.git',
      branch: null,
    },
    { path: '/home/sam/code/notes', remote: null, branch: null },
  ];
  hub = await createTestHub({
    machines: network.machines,
    openForge: () => createFakeForge(world),
  });
  session = await hub.setUp();
  const created = await hub.request('POST', '/api/workspaces', {
    session,
    body: { name: 'Work', colour: 'teal' },
  });
  work = `/api/w/${(await readAs(createWorkspaceRoute, created)).id}`;
  const connect = async (address: string) => {
    const body = { service: 'gitlab', label: address, token: 'token', address };
    return (await readAs(saveConnectionRoute, await send('POST', '/connections', body))).id;
  };
  const connectionId = await connect('https://forge.example');
  await connect('https://gitlab.example.com');
  const added = await send('POST', '/projects', { connectionId, repository: 'acme/web' });
  project = await readAs(addProjectRoute, added);
  const login = { user: 'sam', fingerprint: fakeFingerprint('laptop') };
  const machine = await send('POST', '/machines', { device: 'laptop', login });
  machineId = (await readAs(addMachineRoute, machine)).id;
});

afterEach(() => hub.close());

const set = (folder: string) =>
  send('PUT', `/projects/${project.id}/checkouts/${machineId}`, { folder });

const listed = async () =>
  (await readAs(listProjectsRoute, await send('GET', '/projects'))).projects[0];

test('repositories under a folder are matched to projects and connections', async () => {
  const find = () => send('GET', `/machines/${machineId}/repositories?folder=~/code`);
  const { repositories } = await readAs(findRepositoriesRoute, await find());
  const [web, api, notes] = repositories;
  expect(web?.projectId).toBe(project.id);
  expect(api).toMatchObject({
    origin: { host: 'gitlab.example.com', repository: 'acme/api' },
    projectId: null,
    connectionId: expect.any(String),
  });
  expect(notes).toMatchObject({ origin: null, projectId: null, connectionId: null });
  expect(await (await find()).text()).not.toContain('hunter2');
});

test('a connection lists the repositories that are not projects yet', async () => {
  const path = `/connections/${project.connectionId}/repositories`;
  const listed = await readAs(listRepositoriesRoute, await send('GET', path));
  expect(listed).toEqual({ repositories: ['acme/api'] });
  world.listsOrganizations = false;
  // The project's owner is asked for by name.
  expect(await readAs(listRepositoriesRoute, await send('GET', path))).toEqual(listed);
  const other = await readAs(listRepositoriesRoute, await send('GET', `${path}?owner=other`));
  expect(other).toEqual({ repositories: [] });
  world.listsOrganizations = true;
  expect((await send('GET', `${path}?owner=..%2Fuser`)).status).toBe(400);
  expect((await send('GET', '/connections/nowhere/repositories')).status).toBe(404);
});

test('a checkout is kept with its full path, once the machine confirmed it', async () => {
  const { checkouts } = await readAs(setCheckoutRoute, await set('~/code/web/'));
  expect(checkouts).toEqual({ [machineId]: '/home/sam/code/web' });
  expect((await listed())?.checkouts).toEqual(checkouts);

  expect((await set('~/code')).status).toBe(400);
  const other = await set('~/code/api');
  expect(other.status).toBe(409);
  expect(await messageFrom(other)).toContain('is not acme/web');
  // Only the user can know what a repository without a remote is.
  expect((await set('/home/sam/code/notes')).status).toBe(200);
});

test('a checkout goes with its machine, or by itself', async () => {
  await set('~/code/web');
  await send('DELETE', `/projects/${project.id}/checkouts/${machineId}`);
  expect((await listed())?.checkouts).toEqual({});
  await set('~/code/web');
  await send('DELETE', `/machines/${machineId}`);
  expect((await listed())?.checkouts).toEqual({});
});

test('a project has Jira keys, each once and in capitals', async () => {
  const change = (body: unknown) => send('PATCH', `/projects/${project.id}`, body);
  const changed = await readAs(
    changeProjectRoute,
    await change({ jiraKeys: ['web', 'OPS', 'WEB'] }),
  );
  expect(changed).toMatchObject({ jiraKeys: ['WEB', 'OPS'], baseBranch: 'main' });
  await change({ baseBranch: 'develop' });
  expect(await listed()).toMatchObject({ jiraKeys: ['WEB', 'OPS'], baseBranch: 'develop' });
  expect((await change({ jiraKeys: ['WEB-1'] })).status).toBe(400);
});
