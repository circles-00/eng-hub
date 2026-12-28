import type { MachineAccess, MachineProblem, MachineResult } from '@eng/core';
import type { HostKeys } from './host-keys';
import type { LocalNetwork } from './local-network';
import type { Places } from './places';
import type { Tailscale, TailscaleDevice } from './tailscale';

/** Tailscale gets this head start, because it is used when both work. */
const headStartMs = 1_500;
/** The last address gets this one, because looking up names asks the whole network. */
const lastAddressMs = 1_000;
const nearbySeconds = 3;
/** A relayed connection between two networks can take some seconds. */
const tailscaleSeconds = 4;
/** Commands that follow each other go the same way without looking again. */
const freshMs = 10_000;

type Named = Pick<MachineAccess, 'device' | 'login'> & { id?: string };

/** A server that refused is left alone for this long. SSH servers lock out who keeps trying. */
const leaveAloneMs = 30_000;

interface Options {
  tailscale: Tailscale;
  local: LocalNetwork;
  hostKeys: HostKeys;
  places: Places;
  /** Whether it answers there over the connection that is already open, if there is one. */
  answersOnOpen: (machine: MachineAccess, address: string) => Promise<boolean>;
}

/** Finds the address of a machine by its pinned key, on Tailscale or else on the local network. */
export function createLocator({ tailscale, local, hostKeys, places, answersOnOpen }: Options) {
  const recent = new Map<string, { at: number; address: string }>();
  const turnedAway = new Map<string, number>();
  const looking = new Map<string, Promise<MachineResult<string>>>();
  const idOf = ({ device, login }: Named) => `${device} ${login?.hostKey}`;

  function look(machine: Named): Promise<MachineResult<string>> {
    const id = idOf(machine);
    const running = looking.get(id);
    if (running) return running;
    const since = turnedAway.get(id);
    if (since !== undefined && performance.now() - since < leaveAloneMs) {
      return Promise.resolve({ ok: false, problem: 'turned_away' });
    }
    const search = findOnOpen(machine)
      .then((address) => address ?? find(machine))
      .then((found) => {
        if (!found.ok && found.problem === 'turned_away') turnedAway.set(id, performance.now());
        else turnedAway.delete(id);
        if (found.ok) recent.set(id, { at: performance.now(), address: found.value });
        else recent.delete(id);
        return found;
      })
      .finally(() => looking.delete(id));
    looking.set(id, search);
    return search;
  }

  /** Every new connection that does not sign in counts against the hub, so this goes first. */
  async function findOnOpen({ id, device, login }: Named) {
    const address = recent.get(idOf({ device, login }))?.address;
    if (!id || !login || !address) return undefined;
    // Tailscale is used while it is up, so a change there means looking again.
    const devices = await tailscale.list();
    const there = devices.ok ? onTailscale(devices.value, { device, login }) : undefined;
    const expected = there?.address ?? places.of(login.hostKey).address;
    if (address !== expected) return undefined;
    const answers = await answersOnOpen({ id, device, login }, address);
    return answers ? ({ ok: true, value: address } as const) : undefined;
  }

  async function find(machine: Named): Promise<MachineResult<string>> {
    const hostKey = machine.login?.hostKey;
    if (!hostKey) return { ok: false, problem: 'not_this_computer' };
    const devices = await tailscale.list();
    const device = devices.ok ? onTailscale(devices.value, machine) : undefined;
    if (!device) {
      const nearby = await findNearby(machine.device, hostKey);
      if (nearby.ok || nearby.problem !== 'no_answer' || isLocalName(machine.device)) return nearby;
      return { ok: false, problem: devices.ok ? 'unknown_device' : 'no_network' };
    }
    const { name, address, nearbyAddress } = device;
    if (nearbyAddress) places.remember(hostKey, { address: nearbyAddress }, true);
    const viaTailscale = (): MachineResult<string> => {
      places.remember(hostKey, { tailscale: name }, true);
      return { ok: true, value: address };
    };
    // The list alone can call a sleeping device online for minutes, so this asks the device.
    const check = findProblem(address, hostKey, tailscaleSeconds);
    const early = await Promise.race([check, Bun.sleep(headStartMs).then(() => 'late')]);
    if (early === undefined) return viaTailscale();
    const nearby = await findNearby(machine.device, hostKey);
    if (nearby.ok) return nearby;
    const problem = await check;
    return problem === undefined ? viaTailscale() : explain([problem, nearby.problem]);
  }

  function onTailscale(devices: TailscaleDevice[], { device, login }: Named) {
    const known = login && places.of(login.hostKey).tailscale;
    const others = devices.filter(({ isHub }) => !isHub);
    return (
      others.find(({ name, address }) => name === device || address === device) ??
      others.find(({ name }) => name === known)
    );
  }

  async function findNearby(device: string, hostKey: string): Promise<MachineResult<string>> {
    const checks = new Map<string, Promise<MachineProblem | undefined>>();
    const check = (address: string) => {
      const running = checks.get(address) ?? findProblem(address, hostKey, nearbySeconds);
      checks.set(address, running);
      return running;
    };
    const found = (address: string): MachineResult<string> => {
      places.remember(hostKey, { address }, true);
      return { ok: true, value: address };
    };

    const { address: last, name } = places.of(hostKey);
    if (last && local.isAllowed(last)) {
      const early = await Promise.race([check(last), Bun.sleep(lastAddressMs).then(() => 'late')]);
      if (early === undefined) return found(last);
    }
    const [named, ...guessed] = await Promise.all(
      [
        isLocalName(device) ? device : undefined,
        name,
        isLocalName(device) ? undefined : `${device}.local`,
      ].map(async (name) => (name ? (await local.addressesOf(name)).filter(local.isAllowed) : [])),
    );
    for (const address of [...(named ?? []), ...guessed.flat()]) check(address);
    const address = await firstWithout(checks);
    if (address) return found(address);
    // Only about the name or address that the user knows it by. Elsewhere it is just another device.
    return explain(await Promise.all((named ?? []).map(check)));
  }

  async function findProblem(address: string, hostKey: string, seconds: number) {
    const shown = await hostKeys.read(address, { expected: hostKey, seconds });
    if (!shown.ok) return shown.problem;
    return shown.value === hostKey ? undefined : 'identity_changed';
  }

  return {
    onTailscale,
    async locate(machine: Named): Promise<MachineResult<string>> {
      const last = recent.get(idOf(machine));
      if (last && performance.now() - last.at < freshMs) return { ok: true, value: last.address };
      return look(machine);
    },
    look,
    tryAgain: (machine: Named) => void turnedAway.delete(idOf(machine)),
    /** After it failed there, so that the next command looks for another way. */
    forget: (machine: Named) => void recent.delete(idOf(machine)),
  };
}

export type Locator = ReturnType<typeof createLocator>;

/** Tailscale's own names have no dot, unless the device belongs to someone else's network. */
export const isLocalName = (device: string) => device.includes('.') && !device.endsWith('.ts.net');

/** The most telling of what went wrong on each way. */
function explain(problems: readonly (MachineProblem | undefined)[]): MachineResult<never> {
  const told = (['identity_changed', 'turned_away', 'ssh_off'] as const).find((one) =>
    problems.includes(one),
  );
  return { ok: false, problem: told ?? 'no_answer' };
}

/** The first address that turns out to have no problem, without waiting for the others. */
function firstWithout(
  checks: ReadonlyMap<string, Promise<MachineProblem | undefined>>,
): Promise<string | undefined> {
  const { promise, resolve } = Promise.withResolvers<string | undefined>();
  const all = [...checks].map(async ([address, check]) => {
    if ((await check) === undefined) resolve(address);
  });
  void Promise.all(all).then(() => resolve(undefined));
  return promise;
}
