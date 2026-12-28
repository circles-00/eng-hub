import { hostname } from 'node:os';
import type {
  FoundDevice,
  MachineAccess,
  MachineDirectory,
  MachineProblem,
  MachineResult,
} from '@eng/core';
import type { HostKeys } from './host-keys';
import { fingerprintOf } from './hub-key';
import type { LocalNetwork } from './local-network';
import { isLocalName, type Locator } from './locator';
import type { Places } from './places';
import type { Tailscale, TailscaleDevice } from './tailscale';

const keySeconds = 3;

interface Options {
  tailscale: Tailscale;
  local: LocalNetwork;
  hostKeys: HostKeys;
  places: Places;
  locator: Locator;
  /** Opens the connection that is then used to see whether a machine is there. */
  signIn: (machine: MachineAccess) => Promise<void>;
  tryAgain: (machine: MachineAccess) => void;
  /** Whether commands for this computer can run directly. Not when the hub is in a container. */
  isOnHost: boolean;
}

export function createDirectory({
  tailscale,
  local,
  hostKeys,
  places,
  locator,
  signIn,
  tryAgain,
  isOnHost,
}: Options): MachineDirectory & { checkOwn(device: string): Promise<MachineResult<void>> } {
  const ownNames = new Set(isOnHost ? [ownName()] : []);

  /** Devices on Tailscale, or only this computer without it. */
  async function readTailscale() {
    const devices = await tailscale.list();
    const own = devices.ok ? devices.value.find(({ isHub }) => isHub) : undefined;
    if (own) ownNames.add(own.name);
    return devices;
  }

  /** So that a device that is on both networks is listed once. */
  async function readTailscaleKeys(devices: TailscaleDevice[]): Promise<void> {
    await Promise.all(
      devices
        .filter(({ online, isHub, canRunAgents }) => online && !isHub && canRunAgents)
        .map(async ({ name, address }) => {
          const hostKey = await hostKeys.read(address, { seconds: keySeconds });
          if (hostKey.ok) places.remember(hostKey.value, { tailscale: name });
        }),
    );
  }

  const describe = (
    { address, nearbyAddress, ...device }: TailscaleDevice,
    nearby: string | null,
  ): FoundDevice => ({
    ...device,
    online: device.online || nearby !== null,
    networks: nearby === null ? ['tailscale'] : ['tailscale', 'local'],
    address: nearby,
    hostKey: places.keyOf(device.name) ?? null,
  });

  async function checkOwn(device: string): Promise<MachineResult<void>> {
    const devices = await readTailscale();
    if (ownNames.has(device)) return { ok: true, value: undefined };
    if (!devices.ok) return fail('no_network');
    const isOther = devices.value.some(({ name }) => name === device);
    // After a move to another host, this name belongs to a computer that needs SSH.
    return fail(isOther ? 'not_this_computer' : 'unknown_device');
  }

  return {
    checkOwn,

    async list({ search = false, saved = [] } = {}) {
      const state = local.state();
      const [devices, nearby] = await Promise.all([
        readTailscale(),
        search && state === 'ready' ? local.search() : local.found(),
      ]);
      const onTailscale = devices.ok ? devices.value : [];
      if (search && nearby?.length) await readTailscaleKeys(onTailscale);
      for (const { device, login } of saved) {
        const isListed = onTailscale.some(({ name, isHub }) => name === device && !isHub);
        if (login && isListed && !places.keyOf(device)) {
          places.remember(login.hostKey, { tailscale: device });
        }
      }
      for (const { hostKey, name, address } of nearby ?? []) {
        places.remember(hostKey, { address, ...(name !== address && { name }) });
      }
      const both = onTailscale.map((device) => {
        const hostKey = places.keyOf(device.name);
        const same = nearby?.find((other) => other.hostKey === hostKey);
        return describe(device, same?.address ?? null);
      });
      const listed = new Set(both.map(({ hostKey }) => hostKey));
      const others = (nearby ?? []).filter(({ hostKey }) => !listed.has(hostKey)).map(toLocal);
      const own = isOnHost && !both.some(({ isHub }) => isHub) ? [thisComputer()] : [];
      return {
        devices: [...own, ...both, ...others],
        tailscale: devices.ok ? 'ready' : devices.problem,
        localNetwork: state === 'ready' ? (nearby ? 'searched' : 'not_searched') : state,
      };
    },

    async answers(machine) {
      if (!machine.login) return (await checkOwn(machine.device)).ok;
      const found = await locator.look(machine);
      if (found.ok) void signIn(machine);
      return found.ok;
    },

    tryAgain,

    async readIdentity(machine) {
      const { device, login } = machine;
      const devices = await readTailscale();
      if (ownNames.has(device) || local.isOwn(device)) return fail('this_computer');
      const onTailscale = devices.ok ? locator.onTailscale(devices.value, machine) : undefined;
      let problem: MachineProblem | undefined;
      if (onTailscale) {
        const shown = await hostKeys.read(onTailscale.address);
        if (shown.ok) {
          places.remember(shown.value, { tailscale: onTailscale.name });
          if (login && login.hostKey !== shown.value) local.forget(login.hostKey);
          return identity(shown.value, describe(onTailscale, null));
        }
        problem = shown.problem;
      }

      // A machine that is known can also be where it was last seen. The user compares the key.
      const located = login && (await locator.look(machine));
      const last = login && places.of(login.hostKey).address;
      const names = isLocalName(device) ? [device] : [`${device}.local`, device];
      const resolved = (await Promise.all(names.map(local.addressesOf))).flat();
      const [address] = [
        ...(located?.ok ? [located.value] : []),
        ...resolved,
        ...(last ? [last] : []),
      ].filter(local.isAllowed);
      if (!address) {
        if (resolved.length > 0) return fail('not_private');
        if (problem) return fail(problem);
        return fail(devices.ok || isLocalName(device) ? 'unknown_device' : 'no_network');
      }
      if (local.isOwn(address)) return fail('this_computer');
      const hostKey = await hostKeys.read(address);
      if (!hostKey.ok) return hostKey;
      if (login && login.hostKey !== hostKey.value) local.forget(login.hostKey);
      const known = devices.ok
        ? devices.value.find(({ name }) => places.keyOf(name) === hostKey.value)
        : undefined;
      const itsName = await local.nameOf(address);
      const isTypedName = isLocalName(device) && device !== address;
      const name = isTypedName ? device : (itsName ?? address);
      places.remember(hostKey.value, { address, ...(name !== address && { name }) });
      return identity(
        hostKey.value,
        known ? describe(known, address) : toLocal({ name, address, hostKey: hostKey.value }),
      );
    },
  };

  function identity(hostKey: string, device: FoundDevice) {
    return { ok: true, value: { hostKey, fingerprint: fingerprintOf(hostKey), device } } as const;
  }
}

const fail = <Problem>(problem: Problem) => ({ ok: false, problem }) as const;

const toLocal = (device: { name: string; address: string; hostKey: string }): FoundDevice => ({
  ...device,
  // The first check finds out.
  system: '',
  online: true,
  isHub: false,
  canRunAgents: true,
  networks: ['local'],
});

const thisComputer = (): FoundDevice => ({
  name: ownName(),
  system: process.platform === 'darwin' ? 'macOS' : 'linux',
  online: true,
  isHub: true,
  canRunAgents: true,
  networks: [],
  address: null,
  hostKey: null,
});

/** As Tailscale would name it, so that this computer keeps its name when Tailscale comes or goes. */
function ownName(): string {
  const [name = ''] = hostname().toLowerCase().split('.');
  return name.replaceAll(/[^a-z0-9-]+/g, '-').replaceAll(/^-+|-+$/g, '') || 'this-computer';
}
