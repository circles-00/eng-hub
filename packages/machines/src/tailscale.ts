import type { FoundDevice, TailscaleState } from '@eng/core';
import { z } from 'zod';
import { runProcess } from './run-process';

const statusTimeoutMs = 4_000;
const answerTimeoutMs = 4_000;
/** Several commands at once ask for the same list. */
const freshMs = 2_000;

const nodeSchema = z.object({
  DNSName: z.string(),
  OS: z.string(),
  Online: z.boolean(),
  TailscaleIPs: z.array(z.string()).nullish(),
  /** Where its traffic goes now, such as `192.168.1.20:41641`. Empty when that is a relay. */
  CurAddr: z.string().optional(),
});

const statusSchema = z.object({
  BackendState: z.string(),
  MagicDNSSuffix: z.string().optional(),
  Self: nodeSchema.optional(),
  Peer: z.record(z.string(), nodeSchema).nullish(),
});

export interface TailscaleDevice
  extends Pick<FoundDevice, 'name' | 'system' | 'online' | 'isHub' | 'canRunAgents'> {
  /** Its Tailscale address, which stays in this package. */
  address: string;
  /** Where it is on the hub's own network, as far as Tailscale tells. */
  nearbyAddress: string | undefined;
}

type Devices =
  { ok: true; value: TailscaleDevice[] } | { ok: false; problem: Exclude<TailscaleState, 'ready'> };

interface Options {
  program: string;
  /** Whether commands for this computer can run directly. Not when the hub is in a container. */
  isOnHost: boolean;
}

export function createTailscale({ program, isOnHost }: Options) {
  let last: { at: number; devices: Promise<Devices> } | undefined;

  function list(): Promise<Devices> {
    const now = performance.now();
    if (!last || now - last.at > freshMs) last = { at: now, devices: read() };
    return last.devices;
  }

  async function read(): Promise<Devices> {
    const answer = await ask(['status', '--json'], statusTimeoutMs);
    if (answer === 'not_installed') return { ok: false, problem: answer };
    const status = statusSchema.safeParse(answer && parseJson(answer));
    if (!status.success) return { ok: false, problem: 'not_running' };
    const { BackendState: state } = status.data;
    if (state !== 'Running') {
      return { ok: false, problem: state === 'NeedsLogin' ? 'signed_out' : 'not_running' };
    }
    const { Self: self, Peer: peers, MagicDNSSuffix: suffix = '' } = status.data;
    const toDevice = (node: z.infer<typeof nodeSchema>, isHub: boolean): TailscaleDevice[] => {
      const [address] = node.TailscaleIPs ?? [];
      const name = nameOf(node.DNSName, suffix);
      // Exit nodes of Mullvad are listed as devices, and there are hundreds.
      if (!address || !name || name.endsWith('.mullvad.ts.net')) return [];
      return [
        {
          name,
          address,
          isHub,
          system: node.OS,
          online: node.Online,
          canRunAgents: /^(linux|macos)$/i.test(node.OS),
          nearbyAddress: /^(192\.168|10|172)\.[\d.]+(?=:\d+$)/.exec(node.CurAddr ?? '')?.[0],
        },
      ];
    };
    const own = self ? toDevice(self, isOnHost) : [];
    const others = Object.values(peers ?? {})
      .flatMap((node) => toDevice(node, false))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, value: [...own, ...others] };
  }

  /** Undefined when it failed. */
  async function ask(args: string[], timeoutMs: number): Promise<string | undefined> {
    try {
      const result = await runProcess(
        { words: [program, ...args], cwd: '/', env: { PATH: process.env.PATH ?? '' } },
        { timeoutMs, largestOutput: 20_000_000 },
      );
      if (!result.ok || result.value.exitCode !== 0) return undefined;
      return new TextDecoder().decode(result.value.output);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return 'not_installed';
      }
      throw error;
    }
  }

  return {
    list,
    /** The list alone can call a sleeping device online for minutes, so this asks the device. */
    async answers(name: string): Promise<boolean> {
      const devices = await list();
      const device = devices.ok && devices.value.find((candidate) => candidate.name === name);
      if (!device) return false;
      const seconds = `${answerTimeoutMs / 1000}s`;
      const ping = ['ping', '--c=1', `--timeout=${seconds}`, '--until-direct=false'];
      const answer = await ask([...ping, device.address], answerTimeoutMs + 1_000);
      return answer !== undefined && answer !== 'not_installed';
    },
  };
}

export type Tailscale = ReturnType<typeof createTailscale>;

/** Short inside the user's own network. A device shared from another keeps its full name. */
function nameOf(dnsName: string, suffix: string): string {
  const name = dnsName.replace(/\.$/, '');
  return suffix && name.endsWith(`.${suffix}`) ? name.slice(0, -suffix.length - 1) : name;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
