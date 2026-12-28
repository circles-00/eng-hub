import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  addMachineRoute,
  checkMachineRoute,
  createWorkspaceRoute,
  listAuditRoute,
  listMachinesRoute,
  type Machine,
  trustMachineRoute,
} from '@eng/contracts';
import { createFakeMachines, fakeFingerprint } from '@eng/testing';
import { createTestHub, messageFrom, readAs, type TestHub } from '../test-hub';

let hub: TestHub;
let network: ReturnType<typeof createFakeMachines>;
let session: string;
let work: string;

beforeEach(async () => {
  network = createFakeMachines(['laptop', 'spare']);
  hub = await createTestHub({ machines: network.machines });
  session = await hub.setUp();
  work = await createWorkspace('Work');
});

afterEach(() => hub.close());

async function createWorkspace(name: string): Promise<string> {
  const body = { name, colour: 'teal' };
  const created = await hub.request('POST', '/api/workspaces', { session, body });
  const { id } = await readAs(createWorkspaceRoute, created);
  return `/api/w/${id}`;
}

const send = (method: string, path: string, body?: unknown) =>
  hub.request(method, path, { session, body });

const wanted = (device: string, user = 'sam') => ({
  device,
  login: { user, fingerprint: fakeFingerprint(device) },
});

const add = (body: unknown, workspace = work) => send('POST', `${workspace}/machines`, body);

async function addLaptop(workspace = work, user = 'sam'): Promise<Machine> {
  return readAs(addMachineRoute, await add(wanted('laptop', user), workspace));
}

const list = async (workspace = work) =>
  (await readAs(listMachinesRoute, await send('GET', `${workspace}/machines`))).machines;

test('a machine is added with the identity the user confirmed, and audited', async () => {
  const machine = await addLaptop();
  expect(machine).toMatchObject({
    device: 'laptop',
    login: { user: 'sam', fingerprint: fakeFingerprint('laptop') },
    claudeFolder: '~/.claude',
    check: null,
    online: null,
  });
  expect(await list()).toEqual([machine]);
  const { entries } = await readAs(listAuditRoute, await send('GET', `${work}/audit`));
  expect(entries[0]).toMatchObject({ action: 'machine_added', subject: 'laptop as sam' });
});

test('one that changed its identity meanwhile, or is unknown or added already, is refused', async () => {
  network.device('laptop').identity = 'posing';
  const changed = await add(wanted('laptop'));
  expect(changed.status).toBe(409);
  expect(await messageFrom(changed)).toContain('another identity');
  expect((await add(wanted('nobody'))).status).toBe(502);
  network.device('laptop').identity = 'laptop';
  await addLaptop();
  expect((await add(wanted('laptop'))).status).toBe(409);
  expect(await list()).toHaveLength(1);
});

test("the hub's own computer needs no login, and nothing else goes without one", async () => {
  expect((await add({ device: 'laptop', login: null })).status).toBe(409);
  expect((await add(wanted('hub'))).status).toBe(409);
  const own = await readAs(addMachineRoute, await add({ device: 'hub', login: null }));
  expect(own.login).toBeNull();
});

test.each(['-oProxyCommand=x', 'sam x', '$(id)', ''])('%s is not a user name', async (user) => {
  expect((await add(wanted('laptop', user))).status).toBe(400);
});

test('two workspaces on one machine keep their folders and Claude settings apart', async () => {
  const side = await createWorkspace('Side');
  const first = await addLaptop();
  const second = await addLaptop(side);
  expect(first.folder).not.toBe(second.folder);
  expect(first.claudeFolder).toBe('~/.claude');
  expect(second.claudeFolder).toBe(`${second.folder}/claude`);
  // Another user of that machine has a sign-in of their own.
  const third = await addLaptop(await createWorkspace('Third'), 'alex');
  expect(third.claudeFolder).toBe('~/.claude');

  await send('DELETE', `${work}/machines/${first.id}`);
  expect((await addLaptop()).claudeFolder).toBe('~/.claude');
  expect(await list(side)).toEqual([second]);
});

describe('checking', () => {
  test('keeps the result with its time', async () => {
    const { id } = await addLaptop();
    network.device('laptop').letsHubIn = false;
    const response = await send('POST', `${work}/machines/${id}/check`);
    const { check } = await readAs(checkMachineRoute, response);
    expect(check?.parts[0]).toMatchObject({ part: 'ssh', state: 'failed' });
    expect((await list())[0]?.check).toEqual(check);
  });

  test('a machine removed during the check does not come back', async () => {
    const { id } = await addLaptop();
    const held = Promise.withResolvers<{ system: null; parts: [] }>();
    network.machines.survey.check = () => held.promise;
    const checking = send('POST', `${work}/machines/${id}/check`);
    await send('DELETE', `${work}/machines/${id}`);
    held.resolve({ system: null, parts: [] });
    expect((await checking).status).toBe(404);
    expect(await list()).toEqual([]);
  });
});

test('a new identity is trusted only after the user confirmed that one', async () => {
  const { id } = await addLaptop();
  network.device('laptop').identity = 'reinstalled';
  const trust = (identity: string) =>
    send('PUT', `${work}/machines/${id}/identity`, { fingerprint: fakeFingerprint(identity) });
  expect((await trust('laptop')).status).toBe(409);
  const { login } = await readAs(trustMachineRoute, await trust('reinstalled'));
  expect(login?.fingerprint).toBe(fakeFingerprint('reinstalled'));
});

test('without Tailscale, the page says so', async () => {
  network.machines.directory.list = async () => ({ ok: false, problem: 'no_network' });
  const response = await send('GET', `${work}/devices`);
  expect(response.status).toBe(502);
  expect(await messageFrom(response)).toContain('Tailscale is not running');
});
