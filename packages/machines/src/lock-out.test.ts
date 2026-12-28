import { afterEach, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { MachineAccess, Machines } from '@eng/core';
import { type SshNetwork, startSshNetwork } from '@eng/testing';
import { openMachines } from './index';

// SSH servers lock out a computer that connects too often without signing in. They count 1 s for
// a connection that only looks, 5 s for a refused user, and start to refuse at 15 s.

let network: SshNetwork;
let machines: Machines & { close(): void };
let laptop: MachineAccess;

beforeEach(async () => {
  network = await startSshNetwork(['laptop'], { onTailscale: [], locksOut: true });
  machines = await openMachines({
    keyFile: join(network.folder, 'ssh-key'),
    folder: network.folder,
    home: network.home,
    tailscale: network.tailscale,
    localNetworks: network.localNetworks,
    nameLookup: network.nameLookup,
    sshPort: network.port,
    isOnHost: true,
    agents: { program: 'x', oldestVersion: '0', install: 'x', update: 'x' },
  });
  const identity = await machines.directory.readIdentity({ device: '127.0.1.2', login: null });
  if (!identity.ok) throw new Error(identity.problem);
  const { hostKey } = identity.value;
  laptop = {
    id: 'laptop',
    device: '127.0.1.2',
    login: { user: network.machine('laptop').user, hostKey },
  };
});

afterEach(async () => {
  machines.close();
  await network.stop();
});

const letHubIn = () =>
  Bun.spawnSync(['sh', '-c', machines.setupScript], {
    env: { HOME: network.machine('laptop').home, PATH: process.env.PATH },
  });
const run = () => machines.executor.run(laptop, { program: 'true' });

test('asking all the time whether it is there does not lock the hub out', async () => {
  letHubIn();
  expect((await run()).ok).toBe(true);
  for (let times = 0; times < 60; times += 1) {
    expect(await machines.directory.answers(laptop)).toBe(true);
  }
  machines.executor.disconnect(laptop);
  await Bun.sleep(300);
  expect((await run()).ok).toBe(true);
}, 30_000);

test('a user that is refused is not tried again and again', async () => {
  for (let times = 0; times < 20; times += 1) {
    expect(await run()).toEqual({ ok: false, problem: 'access_refused' });
  }
  letHubIn();
  machines.directory.tryAgain(laptop);
  expect((await run()).ok).toBe(true);
}, 30_000);

test('says so when it is locked out, and leaves the machine alone', async () => {
  for (let times = 0; times < 40; times += 1) {
    await machines.directory.readIdentity({ device: '127.0.1.2', login: null });
  }
  expect(await run()).toEqual({ ok: false, problem: 'turned_away' });
  const from = performance.now();
  expect(await run()).toEqual({ ok: false, problem: 'turned_away' });
  expect(performance.now() - from).toBeLessThan(50);
}, 60_000);
