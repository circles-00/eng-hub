import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  addMachineRoute,
  checkMachineRoute,
  createWorkspaceRoute,
  listAuditRoute,
  listDevicesRoute,
  listMachinesRoute,
  type Machine,
  trustMachineRoute,
} from '@eng/contracts';
import type { StoredAgent } from '@eng/core';
import { createFakeMachines, fakeFingerprint } from '@eng/testing';
import { createTestHub, messageFrom, readAs, type TestHub } from '../test-hub';

let hub: TestHub;
let network: ReturnType<typeof createFakeMachines>;
let session: string;
let work: string;

beforeEach(async () => {
  network = createFakeMachines(['laptop', 'spare', 'laptop.local']);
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

const devices = async (workspace = work, search = 'no') =>
  readAs(listDevicesRoute, await send('GET', `${workspace}/devices?search=${search}`));

/** Seen on the local network beside Tailscale, or instead of it. */
function showLocally(name: string, identity: string) {
  const device = {
    name,
    hostKey: `ssh-ed25519 ${identity}`,
    isHub: false,
    online: true,
    system: '',
    canRunAgents: true,
    networks: ['local' as const],
    address: '192.168.1.20',
  };
  const { directory } = network.machines;
  directory.list = async () => ({
    devices: [device],
    tailscale: 'not_running',
    localNetwork: 'searched',
  });
  directory.readIdentity = async () => ({
    ok: true,
    value: {
      hostKey: device.hostKey,
      fingerprint: fakeFingerprint(identity),
      device,
    },
  });
}

test('the local network is only searched when the page asks', async () => {
  expect((await devices()).localNetwork).toBe('not_searched');
  expect((await devices(work, 'yes')).localNetwork).toBe('searched');
});

test('a machine is known by its key, whatever it is called on the other network', async () => {
  await addLaptop();
  const side = await createWorkspace('Side');
  showLocally('laptop.local', 'laptop');
  expect(await devices()).toMatchObject({
    tailscale: 'not_running',
    devices: [{ name: 'laptop.local', address: '192.168.1.20', added: 'laptop' }],
  });
  const body = {
    device: '192.168.1.20',
    login: { user: 'sam', fingerprint: fakeFingerprint('laptop') },
  };
  const again = await add(body);
  expect(again.status).toBe(409);
  expect(await messageFrom(again)).toContain('already in this workspace as laptop');

  // Another workspace gets its own Claude settings there, and the name rather than the address.
  const second = await readAs(addMachineRoute, await add(body, side));
  expect(second).toMatchObject({ device: 'laptop.local', system: '' });
  expect(second.claudeFolder).toBe(`${second.folder}/claude`);
});

describe('confirming a new identity', () => {
  const trust = (id: string, workspace = work) =>
    send('PUT', `${workspace}/machines/${id}/identity`, {
      fingerprint: fakeFingerprint('reinstalled'),
    });
  const addByOtherName = async (workspace: string) => {
    network.device('laptop').identity = 'reinstalled';
    network.device('laptop.local').identity = 'reinstalled';
    const login = { user: 'sam', fingerprint: fakeFingerprint('reinstalled') };
    return readAs(addMachineRoute, await add({ device: 'laptop.local', login }, workspace));
  };

  test('gives a workspace its own Claude settings when another took them meanwhile', async () => {
    const first = await addLaptop();
    const side = await createWorkspace('Side');
    expect((await addByOtherName(side)).claudeFolder).toBe('~/.claude');
    const trusted = await readAs(trustMachineRoute, await trust(first.id));
    expect(trusted.claudeFolder).toBe(`${first.folder}/claude`);
    const { entries } = await readAs(listAuditRoute, await send('GET', `${work}/audit`));
    expect(entries[0]?.subject).toBe('laptop, now with its own Claude settings');
  });

  test('lets only one of two workspaces keep them when both confirm at once', async () => {
    const side = await createWorkspace('Side');
    const first = await addLaptop();
    const login = { user: 'sam', fingerprint: fakeFingerprint('laptop.local') };
    const second = await readAs(
      addMachineRoute,
      await add({ device: 'laptop.local', login }, side),
    );
    network.device('laptop').identity = 'reinstalled';
    network.device('laptop.local').identity = 'reinstalled';
    const answers = await Promise.all([trust(first.id), trust(second.id, side)]);
    const folders = await Promise.all(
      answers.map(async (answer) => (await readAs(trustMachineRoute, answer)).claudeFolder),
    );
    expect(folders.filter((folder) => folder === '~/.claude')).toHaveLength(1);
  });

  test('waits for agents that still use the old ones', async () => {
    const { id } = await addLaptop();
    await addByOtherName(await createWorkspace('Side'));
    const workspace = hub.storage.contexts.open(work.split('/').at(-1) ?? '');
    workspace.agents.list = () => [{ machineId: id, phase: 'running' } as StoredAgent];
    const refusal = await trust(id);
    expect(refusal.status).toBe(409);
    expect(await messageFrom(refusal)).toContain('An agent is still listed as running');
  });

  test('refuses a second machine for the same device in one workspace', async () => {
    const { id, login } = await addLaptop();
    await addByOtherName(work);
    const refusal = await trust(id);
    expect(refusal.status).toBe(409);
    expect(await messageFrom(refusal)).toContain('laptop is the same device as laptop.local');
    expect((await list())[0]?.login).toEqual(login);
  });
});

test('the first check tells the system of a machine that Tailscale does not know', async () => {
  showLocally('laptop', 'laptop');
  const { id } = await addLaptop();
  const checked = await send('POST', `${work}/machines/${id}/check`);
  expect((await readAs(checkMachineRoute, checked)).system).toBe('linux');
});

test('checking a machine that does not answer looks for it on the network', async () => {
  const { id } = await addLaptop();
  const searches: unknown[] = [];
  const { directory } = network.machines;
  const { list: listAll } = directory;
  directory.list = (options) => {
    searches.push(options?.search);
    return listAll(options);
  };
  await send('POST', `${work}/machines/${id}/check`);
  expect(searches).toEqual([]);
  network.device('laptop').awake = false;
  await send('POST', `${work}/machines/${id}/check`);
  expect(searches).toEqual([true]);
});

test.each(['-oProxyCommand=x', '192.168.1.20;id', 'sam@laptop', ''])(
  '%p is not a device',
  async (device) => {
    const { login } = wanted('laptop');
    expect((await add({ device, login })).status).toBe(400);
    const path = `${work}/device-identity?device=${encodeURIComponent(device)}`;
    expect((await send('GET', path)).status).toBe(400);
  },
);
