import { lookup } from 'node:dns/promises';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { HostKeys } from './host-keys';
import { hostsOf, isIn, type Range, toNumber, toRange } from './ipv4';
import { runProcess } from './run-process';

const nameTimeoutMs = 2_000;
/** A computer on Wi-Fi that saves power takes some hundred milliseconds. */
const knockTimeoutMs = 1_000;
/** A home network is through in about six seconds. */
const knocksAtOnce = 48;
const mostHosts = 512;
/** Asking again sooner gives the same answer, so that pages can't flood the network. */
const searchPauseMs = 10_000;
/** What was found longer ago may be gone. */
const keepMs = 5 * 60_000;

const privateRanges = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].map(toRange);
const tailscaleRange = toRange('100.64.0.0/10');

/** `auto` is every private network that a real network card is on. */
export type LocalNetworks = 'auto' | 'off' | readonly string[];

export interface LocalDevice {
  /** Its address when it tells no name. */
  name: string;
  address: string;
  hostKey: string;
}

interface Options {
  networks: LocalNetworks;
  /** The `avahi-resolve` program. */
  nameLookup: string;
  hostKeys: HostKeys;
}

/** The devices with SSH near the hub. It connects to that one port and to nothing else. */
export function createLocalNetwork({ networks, nameLookup, hostKeys }: Options) {
  let last: { at: number; devices: LocalDevice[] } | undefined;
  let running: Promise<LocalDevice[]> | undefined;

  const isAllowed = (address: string) =>
    [
      ...privateRanges,
      tailscaleRange,
      ...(typeof networks === 'string' ? [] : networks.map(toRange)),
    ].some((range) => isIn(range, address));

  function ranges(): { whole: Range; near: Range }[] {
    if (networks === 'off') return [];
    if (networks !== 'auto') {
      return networks.map(toRange).map((range) => ({ whole: range, near: range }));
    }
    return Object.entries(networkInterfaces()).flatMap(([name, addresses = []]) =>
      isRealCard(name)
        ? addresses
            .filter(({ family, address }) => family === 'IPv4' && isPrivate(address))
            .map(({ address, cidr }) => {
              const whole = toRange(cidr ?? `${address}/32`);
              const block = toRange(`${address}/24`);
              return { whole, near: whole.last - whole.first > 256 ? block : whole };
            })
        : [],
    );
  }

  async function look(): Promise<LocalDevice[]> {
    const near = ranges();
    const known = (await neighbours()).filter((address) =>
      near.some(({ whole }) => isIn(whole, address)),
    );
    const all = new Set([...known, ...near.flatMap((range) => hostsOf(range.near))]);
    const waiting = [...all].filter((address) => !isOwn(address)).slice(0, mostHosts);
    const devices: LocalDevice[] = [];
    const walk = async () => {
      for (let address = waiting.shift(); address; address = waiting.shift()) {
        if ((await hostKeys.knock(address, knockTimeoutMs)) !== 'open') continue;
        const [hostKey, name] = await Promise.all([hostKeys.read(address), nameOf(address)]);
        if (hostKey.ok) devices.push({ name: name ?? address, address, hostKey: hostKey.value });
      }
    };
    await Promise.all(Array.from({ length: knocksAtOnce }, walk));
    const seen = new Set<string>();
    return (
      devices
        .sort((a, b) => a.name.localeCompare(b.name) || toNumber(a.address) - toNumber(b.address))
        // One on cable and Wi-Fi at once has two addresses.
        .filter(({ hostKey }) => !seen.has(hostKey) && seen.add(hostKey))
    );
  }

  /** The name that a device gives itself on the network. Anyone can claim one, so it proves nothing. */
  async function nameOf(address: string): Promise<string | undefined> {
    const name = (await avahi(['-a', address]))?.toLowerCase();
    return name && /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.local$/.test(name) ? name : undefined;
  }

  /** Undefined without an answer, and where Avahi is not installed. */
  async function avahi(args: string[]): Promise<string | undefined> {
    try {
      const result = await runProcess(
        { words: [nameLookup, ...args], cwd: '/', env: { PATH: process.env.PATH ?? '' } },
        { timeoutMs: nameTimeoutMs, largestOutput: 10_000 },
      );
      if (!result.ok) return undefined;
      return new TextDecoder().decode(result.value.output).trim().split('\t')[1];
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
      throw error;
    }
  }

  return {
    state(): 'off' | 'none' | 'ready' {
      if (networks === 'off') return 'off';
      return ranges().length > 0 ? 'ready' : 'none';
    },
    /** One at a time, with a pause between them. */
    async search(): Promise<LocalDevice[]> {
      if (last && performance.now() - last.at < searchPauseMs) return last.devices;
      running ??= look()
        .then((devices) => {
          last = { at: performance.now(), devices };
          return devices;
        })
        .finally(() => {
          running = undefined;
        });
      return running;
    },
    /** What the last search found. Undefined when that is too long ago. */
    found(): LocalDevice[] | undefined {
      return last && performance.now() - last.at < keepMs ? last.devices : undefined;
    },
    /** After the device with this key turned out to have another one now. */
    forget(hostKey: string): void {
      if (last) last.devices = last.devices.filter((device) => device.hostKey !== hostKey);
    },
    isAllowed,
    isOwn,
    nameOf,
    /** Where a name leads, or the address itself. Not every one of them may be used. */
    async addressesOf(name: string): Promise<string[]> {
      if (isIPv4(name)) return [name];
      // `ssh` and others also read `127.1` and `0x7f000001` as addresses.
      if (/(^|\.)(\d+|0x[\da-f]*)$/i.test(name)) return [];
      if (!name.toLowerCase().endsWith('.local')) return resolve(name);
      const answer = await avahi(['-4', '-n', name]);
      return answer && isIPv4(answer) ? [answer] : resolve(name);
    },
  };
}

export type LocalNetwork = ReturnType<typeof createLocalNetwork>;

const isPrivate = (address: string) => privateRanges.some((range) => isIn(range, address));

const isOwn = (address: string) =>
  Object.values(networkInterfaces()).some((all) => all?.some((own) => own.address === address));

/** Containers, tunnels and virtual machines have network cards that aren't. */
const isRealCard = (name: string) =>
  process.platform === 'darwin'
    ? /^en\d+$/.test(name)
    : existsSync(`/sys/class/net/${name}/device`);

/** Whom this computer talked to lately. Nothing is sent for it. Only Linux has this file. */
async function neighbours(): Promise<string[]> {
  const table = await readFile('/proc/net/arp', 'utf8').catch(() => '');
  return table
    .split('\n')
    .map((line) => line.split(/\s+/))
    .filter(([address = '', , flags]) => isIPv4(address) && flags === '0x2')
    .flatMap(([address]) => address ?? []);
}

async function resolve(name: string): Promise<string[]> {
  const late = Bun.sleep(nameTimeoutMs).then(() => []);
  const answers = lookup(name, { family: 4, all: true }).catch(() => []);
  return (await Promise.race([answers, late])).map(({ address }) => address);
}
