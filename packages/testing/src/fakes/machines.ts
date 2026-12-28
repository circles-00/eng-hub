import type { MachineCheck } from '@eng/contracts';
import type {
  FolderFile,
  FoundDevice,
  FoundRepository,
  MachineAccess,
  MachineProblem,
  MachineResult,
  Machines,
} from '@eng/core';

import { createFakeWorkingCopies } from './working-copies';

export interface FakeDevice {
  name: string;
  isHub: boolean;
  awake: boolean;
  sshOn: boolean;
  /** Whether the setup command was run there. */
  letsHubIn: boolean;
  /** Any text. Changing it is a new installation. */
  identity: string;
  /** By path from the home folder. */
  files: Map<string, Uint8Array<ArrayBuffer>>;
  /** Paths of links, from the home folder. */
  links: string[];
  repositories: FoundRepository[];
  parts: MachineCheck['parts'];
}

/** Machines in memory. Commands other than those of the survey and folders are not run. */
export function createFakeMachines(names: readonly string[] = ['laptop']) {
  const copies = createFakeWorkingCopies();
  const devices = new Map(['hub', ...names].map((name) => [name, createDevice(name)]));

  function reach(machine: MachineAccess): MachineResult<FakeDevice> {
    const device = devices.get(machine.device);
    if (!device) return fail('unknown_device');
    if (!machine.login) return device.isHub ? ok(device) : fail('not_this_computer');
    if (!device.awake) return fail('no_answer');
    if (!device.sshOn) return fail('ssh_off');
    if (machine.login.hostKey !== hostKeyOf(device)) return fail('identity_changed');
    return device.letsHubIn ? ok(device) : fail('access_refused');
  }

  /** What is in a folder, by path inside it. */
  function filesIn({ files }: FakeDevice, folder: string): FolderFile[] {
    const start = `${normalise(folder)}/`;
    return [...files]
      .filter(([path]) => path.startsWith(start))
      .map(([path, content]) => ({ path: path.slice(start.length), content }));
  }

  const notRun = () => {
    throw new Error('The fake machines run no commands');
  };

  const machines: Machines = {
    setupScript: 'echo the setup script',
    directory: {
      list: async ({ search = false } = {}) => ({
        devices: [...devices.values()].map(describe),
        tailscale: 'ready',
        localNetwork: search ? 'searched' : 'not_searched',
      }),
      async answers({ device: name, login }) {
        const device = devices.get(name);
        return device?.awake === true && (!login || login.hostKey === hostKeyOf(device));
      },
      tryAgain() {},
      async readIdentity(machine) {
        const device = devices.get(machine.device);
        if (!device) return fail('unknown_device');
        if (!device.awake) return fail('no_answer');
        if (!device.sshOn) return fail('ssh_off');
        if (device.isHub) return fail('this_computer');
        return ok({
          hostKey: hostKeyOf(device),
          fingerprint: fakeFingerprint(device.identity),
          device: describe(device),
        });
      },
    },
    executor: {
      run: notRun,
      stream: notRun,
      disconnect() {},
      async writeFolder(machine, place, files) {
        for (const path of [place, ...files.map((file) => file.path)]) {
          if (path.split('/').some((part) => ['', '.', '..'].includes(part))) {
            throw new Error(`Not a path inside a folder: ${path}`);
          }
        }
        const device = reach(machine);
        if (!device.ok) return device;
        const target = `.local/share/eng-system/${place}`;
        for (const { path } of filesIn(device.value, target)) {
          device.value.files.delete(`${target}/${path}`);
        }
        for (const { path, content } of files) device.value.files.set(`${target}/${path}`, content);
        return ok(undefined);
      },
      async readFolder(machine, folder, limits) {
        const device = reach(machine);
        if (!device.ok) return device;
        const files = filesIn(device.value, folder);
        if (files.length === 0) return fail('no_such_folder');
        const size = files.reduce((total, { content }) => total + content.length, 0);
        if (files.length > limits.files || size > limits.bytes) return fail('too_much_output');
        const start = `${normalise(folder)}/`;
        const leftOut = device.value.links.filter((path) => path.startsWith(start)).length;
        return ok({ files, leftOut });
      },
    },
    survey: {
      async check(machine) {
        const device = reach(machine);
        if (device.ok) return { system: 'linux', parts: device.value.parts };
        const parts: MachineCheck['parts'] = [
          {
            part: 'ssh',
            state: 'failed',
            version: null,
            path: null,
            problem: device.problem,
            command: null,
          },
        ];
        return { system: null, parts };
      },
      async skills(machine, folder) {
        const device = reach(machine);
        if (!device.ok) return device;
        const files = filesIn(device.value, folder);
        if (files.length === 0) return fail('no_such_folder');
        return ok(
          files
            .map(({ path }) => /^(?:([^/]+)\/)?SKILL\.md$/.exec(path))
            .filter((found) => found !== null)
            .map(([, name]) => `/home/sam/${normalise(folder)}${name ? `/${name}` : ''}`),
        );
      },
      async repositories(machine) {
        const device = reach(machine);
        return device.ok ? ok(device.value.repositories) : device;
      },
    },
    workingCopies: copies.workingCopies,
    branches: copies.branches,
  };

  return {
    machines,
    copies,
    device(name: string): FakeDevice {
      const device = devices.get(name);
      if (!device) throw new Error(`No device called ${name}`);
      return device;
    },
  };
}

/** The fingerprint that a fake device with this identity shows. */
export function fakeFingerprint(identity: string): string {
  return `SHA256:${identity
    .replaceAll(/[^A-Za-z0-9]/g, '')
    .padEnd(43, '0')
    .slice(0, 43)}`;
}

function createDevice(name: string): FakeDevice {
  return {
    name,
    isHub: name === 'hub',
    awake: true,
    sshOn: true,
    letsHubIn: true,
    identity: name,
    files: new Map(),
    links: [],
    repositories: [],
    parts: (['ssh', 'git', 'runner', 'claude'] as const).map((part) => ({
      part,
      state: 'ready',
      version: '1.0.0',
      path: `/usr/bin/${part}`,
      problem: null,
      command: null,
    })),
  };
}

const describe = (device: FakeDevice): FoundDevice => ({
  name: device.name,
  isHub: device.isHub,
  online: device.awake,
  system: 'linux',
  canRunAgents: true,
  networks: ['tailscale'],
  address: null,
  hostKey: hostKeyOf(device),
});

const hostKeyOf = ({ identity }: FakeDevice) => `ssh-ed25519 ${identity}`;

/** From the home folder, which is `/home/sam`. */
const normalise = (folder: string) => folder.replace(/^(~|\/home\/sam)\//, '').replace(/\/+$/, '');

function ok<Value>(value: Value): MachineResult<Value> {
  return { ok: true, value };
}

function fail(problem: MachineProblem): MachineResult<never> {
  return { ok: false, problem };
}
