import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deviceNameSchema } from '@eng/contracts';
import type { FoundDevice, MachineAccess, MachineResult, Machines } from '@eng/core';
import { type SshNetwork, startSshNetwork } from '@eng/testing';
import { openMachines } from './index';
import { hostsOf, isIn, toRange } from './ipv4';
import { createLocalNetwork } from './local-network';

// Against real SSH servers of its own, on this computer. `laptop` is on Tailscale and on the local
// network, and `spare` is only on the local network.

let network: SshNetwork;
let folder: string;
let machines: Machines & { close(): void };

const start = (more = {}) =>
  openMachines({
    keyFile: join(folder, 'ssh-key'),
    folder,
    home: network.home,
    tailscale: network.tailscale,
    localNetworks: network.localNetworks,
    nameLookup: network.nameLookup,
    sshPort: network.port,
    isOnHost: true,
    agents: { program: 'x', oldestVersion: '1.0.0', install: 'x', update: 'x' },
    ...more,
  });

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'eng-local-'));
  network = await startSshNetwork(['laptop', 'spare'], { onTailscale: ['laptop'] });
  machines = await start();
});

afterEach(async () => {
  machines.close();
  await network.stop();
  await rm(folder, { recursive: true, force: true });
});

/** As after a restart of the hub. */
async function restart() {
  machines.close();
  machines = await start();
}

function must<Value>(result: MachineResult<Value>): Value {
  if (!result.ok) throw new Error(`It failed: ${result.problem}`);
  return result.value;
}

/** Adds it as a user does, who ran the setup command there. */
async function add(device: string, name: string): Promise<MachineAccess> {
  const { home, user } = network.machine(name);
  const setup = Bun.spawnSync(['sh', '-c', machines.setupScript], {
    env: { HOME: home, PATH: process.env.PATH },
  });
  expect(setup.exitCode).toBe(0);
  const { hostKey, device: found } = must(
    await machines.directory.readIdentity({ device, login: null }),
  );
  return { id: name, device: found.name, login: { user, hostKey } };
}

/** The address that a command arrived at. */
async function reachedAt(machine: MachineAccess): Promise<string> {
  const { output } = must(
    await machines.executor.run(machine, { program: 'printenv', args: ['SSH_CONNECTION'] }),
  );
  return new TextDecoder().decode(output).split(' ')[2] ?? '';
}

/** The hub asks Tailscale at most every two seconds. */
async function turnTailscale(...state: Parameters<SshNetwork['setTailscale']>) {
  await network.setTailscale(...state);
  await Bun.sleep(2_100);
}

const pick = ({ name, networks, address }: FoundDevice) => ({ name, networks, address });

describe('finding devices', () => {
  test('looks through the local network only when asked', async () => {
    const before = await machines.directory.list();
    expect(before.localNetwork).toBe('not_searched');
    expect(before.devices.map(({ name }) => name)).toEqual(['hub', 'laptop']);
    const after = await machines.directory.list({ search: true });
    expect(after.localNetwork).toBe('searched');
    expect(after.devices).toHaveLength(3);
    // What was found stays known for a while.
    expect((await machines.directory.list()).devices).toEqual(after.devices);
  });

  test('lists a device that is on both networks once', async () => {
    const { devices } = await machines.directory.list({ search: true });
    expect(devices.map(pick)).toEqual([
      { name: 'hub', networks: ['tailscale'], address: null },
      { name: 'laptop', networks: ['tailscale', 'local'], address: '127.0.1.2' },
      { name: 'spare.local', networks: ['local'], address: '127.0.1.3' },
    ]);
    expect(JSON.stringify(devices)).not.toContain('127.0.0.');
  });

  test('works without Tailscale, and says what is missing', async () => {
    await network.setTailscale('missing');
    const { tailscale, devices } = await machines.directory.list({ search: true });
    expect(tailscale).toBe('not_installed');
    expect(devices.map(({ name }) => name).slice(1)).toEqual(['laptop.local', 'spare.local']);
  });

  test('shows the address of a device without a name, and none with SSH turned off', async () => {
    await network.machine('laptop').turnSshOff();
    machines.close();
    machines = await start({ nameLookup: join(folder, 'not-there') });
    const { devices } = await machines.directory.list({ search: true });
    expect(devices.map(pick).slice(2)).toEqual([
      { name: '127.0.1.3', networks: ['local'], address: '127.0.1.3' },
    ]);
  });

  test('lists a device with two addresses once', async () => {
    await network.machine('spare').moveTo('127.0.1.3', '127.0.1.9');
    const { devices } = await machines.directory.list({ search: true });
    expect(devices.map(pick).slice(2)).toEqual([
      { name: 'spare.local', networks: ['local'], address: '127.0.1.3' },
    ]);
  });

  test('lists a machine saved by an earlier version once, while it is off on Tailscale', async () => {
    const laptop = await add('laptop', 'laptop');
    await restart();
    const off = { laptop: { address: '127.0.0.99', online: false } };
    const once = { name: 'laptop', online: true, address: '127.0.1.2' };
    const named = (devices: FoundDevice[]) => devices.filter(({ name }) => name.includes('laptop'));

    // Nothing is known of it but what the workspace saved.
    await turnTailscale('Running', off);
    const { devices } = await machines.directory.list({ search: true, saved: [laptop] });
    expect(named(devices)).toMatchObject([once]);

    // It was used over Tailscale before.
    await rm(join(folder, 'places.json'), { force: true });
    await restart();
    await turnTailscale('Running');
    expect(await reachedAt(laptop)).toBe('127.0.0.2');
    await turnTailscale('Running', off);
    const after = await machines.directory.list({ search: true });
    expect(named(after.devices)).toMatchObject([once]);
  }, 20_000);

  test('forgets what it found under a key that was replaced', async () => {
    const laptop = await add('laptop', 'laptop');
    await machines.directory.list({ search: true });
    await network.machine('laptop').changeIdentity();
    const { hostKey } = must(await machines.directory.readIdentity(laptop));
    const { devices } = await machines.directory.list();
    expect(devices.map(({ name }) => name)).toEqual(['hub', 'laptop', 'spare.local']);
    expect(devices[1]?.hostKey).toBe(hostKey);
  });

  test('can be turned off', async () => {
    machines.close();
    machines = await start({ localNetworks: 'off' });
    const found = await machines.directory.list({ search: true });
    expect(found.localNetwork).toBe('off');
    expect(found.devices).toHaveLength(2);
  });
});

describe('adding by address', () => {
  test('finds the device behind a name, an address and an address of Tailscale', async () => {
    const at = async (device: string) =>
      must(await machines.directory.readIdentity({ device, login: null })).device.name;
    expect(await at('127.0.1.3')).toBe('spare.local');
    expect(await at('spare.local')).toBe('spare.local');
    expect(await at('spare')).toBe('spare.local');
    expect(await at('127.0.0.2')).toBe('laptop');
    // Also over the local network, once its key was seen on Tailscale.
    expect(await at('127.0.1.2')).toBe('laptop');
  });

  test.each([
    ['8.8.8.8', 'not_private'],
    ['169.254.1.1', 'not_private'],
    ['localhost', 'not_private'],
    ['127.0.0.1', 'this_computer'],
    ['hub', 'this_computer'],
    ['2130706433', 'unknown_device'],
    ['127.1', 'unknown_device'],
    ['0x7f.0.0.2', 'unknown_device'],
    ['nobody.local', 'unknown_device'],
  ] as const)('refuses %s as %s', async (device, problem) => {
    const answer = await machines.directory.readIdentity({ device, login: null });
    expect(answer).toEqual({ ok: false, problem });
  });

  test.each([
    '-oProxyCommand=touch /tmp/x',
    '-p22',
    'a b',
    'a;id',
    '$(id)',
    '`id`',
    'user@host',
    'host:22',
    'a/b',
    "a'b",
    'a\nb',
    '',
    '.local',
    'laptop.local.-x',
    'x'.repeat(254),
  ])('%j can not be sent', (device) => {
    expect(deviceNameSchema.safeParse(device).success).toBe(false);
  });
});

describe('reaching a machine', () => {
  test('goes over Tailscale while it is up, and over the local network otherwise', async () => {
    const laptop = await add('laptop', 'laptop');
    await machines.directory.list({ search: true });
    expect(await reachedAt(laptop)).toBe('127.0.0.2');

    await turnTailscale('Stopped');
    expect(await machines.directory.answers(laptop)).toBe(true);
    expect(await reachedAt(laptop)).toBe('127.0.1.2');
    const { parts } = await machines.survey.check(laptop, { system: '', claudeFolder: null });
    expect(parts[0]).toMatchObject({ part: 'ssh', state: 'ready' });

    await turnTailscale('Running');
    expect(await machines.directory.answers(laptop)).toBe(true);
    expect(await reachedAt(laptop)).toBe('127.0.0.2');
  }, 20_000);

  test('finds it on the local network after a restart without Tailscale', async () => {
    const laptop = await add('laptop', 'laptop');
    await machines.directory.list({ search: true });
    // It was only ever used over Tailscale.
    expect(await machines.directory.answers(laptop)).toBe(true);
    await turnTailscale('Stopped');
    const saved = await readFile(join(folder, 'places.json'), 'utf8');
    expect(Object.keys(JSON.parse(saved))).toEqual([laptop.login?.hostKey ?? '']);

    await rm(network.nameLookup);
    await restart();
    expect(await reachedAt(laptop)).toBe('127.0.1.2');
  }, 20_000);

  test('follows it to a new address by its name', async () => {
    const spare = await add('127.0.1.3', 'spare');
    expect(await reachedAt(spare)).toBe('127.0.1.3');
    await network.machine('spare').moveTo('127.0.1.9');
    expect(await machines.directory.answers(spare)).toBe(true);
    expect(await reachedAt(spare)).toBe('127.0.1.9');
  }, 20_000);

  test('finds one without a name by its key, wherever it is and whoever has its old address', async () => {
    await rm(network.nameLookup);
    const spare = await add('127.0.1.3', 'spare');
    expect(spare.device).toBe('127.0.1.3');
    await network.machine('spare').moveTo('127.0.1.9');
    await network.machine('laptop').moveTo('127.0.1.3');
    expect(await machines.directory.answers(spare)).toBe(false);
    expect(await machines.executor.run(spare, { program: 'true' })).toEqual({
      ok: false,
      problem: 'identity_changed',
    });
    await machines.directory.list({ search: true });
    expect(await machines.directory.answers(spare)).toBe(true);
    expect(await reachedAt(spare)).toBe('127.0.1.9');
  }, 20_000);

  test('is not misled by another device at its Tailscale address', async () => {
    const laptop = await add('laptop', 'laptop');
    // That is where `spare` answers.
    await turnTailscale('Running', { laptop: { address: '127.0.1.3' } });
    expect(await machines.directory.answers(laptop)).toBe(true);
    expect(await reachedAt(laptop)).toBe('127.0.1.2');
    await network.machine('laptop').turnSshOff();
    expect(await machines.directory.answers(laptop)).toBe(false);
    expect(await machines.executor.run(laptop, { program: 'true' })).toEqual({
      ok: false,
      problem: 'identity_changed',
    });
  }, 20_000);

  test('refuses another key on either way', async () => {
    const laptop = await add('laptop', 'laptop');
    const spare = await add('spare.local', 'spare');
    const refusal = { ok: false, problem: 'identity_changed' } as const;
    await network.machine('spare').changeIdentity();
    expect(await machines.directory.answers(spare)).toBe(false);
    expect(await machines.executor.run(spare, { program: 'true' })).toEqual(refusal);

    await network.machine('laptop').changeIdentity();
    expect(await machines.executor.run(laptop, { program: 'true' })).toEqual(refusal);
    // Someone else's `laptop.local` is not this machine, so nothing is said about it.
    await turnTailscale('Stopped');
    machines.executor.disconnect(laptop);
    expect(await machines.directory.answers(laptop)).toBe(false);

    // What the user confirms next is the new key.
    const shown = must(await machines.directory.readIdentity(laptop));
    expect(shown.hostKey).not.toBe(laptop.login?.hostKey);
  }, 20_000);

  test('sleeps and returns', async () => {
    const spare = await add('spare.local', 'spare');
    expect(await reachedAt(spare)).toBe('127.0.1.3');
    await network.machine('spare').sleep();
    const started = performance.now();
    expect(await machines.directory.answers(spare)).toBe(false);
    // Asked twice, and every 8 s, this still shows within 30 s.
    expect(performance.now() - started).toBeLessThan(10_000);
    await network.machine('spare').wake();
    expect(await machines.directory.answers(spare)).toBe(true);
    expect(await reachedAt(spare)).toBe('127.0.1.3');
  }, 30_000);
});

test('searches one at a time, with a pause after the end', async () => {
  const gate = Promise.withResolvers<'silent'>();
  let searches = 0;
  const local = createLocalNetwork({
    networks: ['127.0.1.2/32'],
    nameLookup: 'not-there',
    hostKeys: {
      knock() {
        searches += 1;
        return gate.promise;
      },
      read: async () => ({ ok: false, problem: 'failed' }),
    },
  });
  let now = 100_000;
  const clock = spyOn(performance, 'now').mockImplementation(() => now);
  try {
    const first = local.search();
    now += 60_000;
    const second = local.search();
    await Bun.sleep(20);
    expect(searches).toBe(1);
    gate.resolve('silent');
    await Promise.all([first, second]);
    now += 9_000;
    await local.search();
    expect(searches).toBe(1);
    now += 2_000;
    await local.search();
    expect(searches).toBe(2);
  } finally {
    clock.mockRestore();
  }
});

test('addresses in a network', () => {
  const home = toRange('192.168.1.110/24');
  expect(hostsOf(home)).toHaveLength(254);
  expect(hostsOf(home)[0]).toBe('192.168.1.1');
  expect(hostsOf(home).at(-1)).toBe('192.168.1.254');
  expect(isIn(home, '192.168.2.1')).toBe(false);
  expect(hostsOf(toRange('10.0.0.4/32'))).toEqual(['10.0.0.4']);
  expect(isIn(toRange('172.16.0.0/12'), '172.31.255.255')).toBe(true);
  expect(isIn(toRange('172.16.0.0/12'), '172.32.0.0')).toBe(false);
});
