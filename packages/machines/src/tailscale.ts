import type { Device } from '@eng/contracts';
import type { MachineResult } from '@eng/core';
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
});

const statusSchema = z.object({
  BackendState: z.string(),
  MagicDNSSuffix: z.string().optional(),
  Self: nodeSchema.optional(),
  Peer: z.record(z.string(), nodeSchema).nullish(),
});

/** With its address, which stays in this package. */
export interface TailscaleDevice extends Device {
  address: string;
}

interface Options {
  program: string;
  /** Whether commands for this computer can run directly. Not when the hub is in a container. */
  isOnHost: boolean;
}

export function createTailscale({ program, isOnHost }: Options) {
  let last: { at: number; devices: Promise<MachineResult<TailscaleDevice[]>> } | undefined;

  function list(): Promise<MachineResult<TailscaleDevice[]>> {
    const now = performance.now();
    if (!last || now - last.at > freshMs) last = { at: now, devices: read() };
    return last.devices;
  }

  async function read(): Promise<MachineResult<TailscaleDevice[]>> {
    const answer = await ask(['status', '--json'], statusTimeoutMs);
    const status = statusSchema.safeParse(answer && parseJson(answer));
    if (!status.success || status.data.BackendState !== 'Running') {
      return { ok: false, problem: 'no_network' };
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
      // Tailscale is not installed where the hub runs.
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
      throw error;
    }
  }

  async function find(name: string): Promise<MachineResult<TailscaleDevice>> {
    const devices = await list();
    if (!devices.ok) return devices;
    const device = devices.value.find((candidate) => candidate.name === name);
    return device ? { ok: true, value: device } : { ok: false, problem: 'unknown_device' };
  }

  return {
    list,
    find,
    /** The list alone can call a sleeping device online for minutes, so this asks the device. */
    async answers(name: string): Promise<boolean> {
      const device = await find(name);
      if (!device.ok) return false;
      if (device.value.isHub) return true;
      const seconds = `${answerTimeoutMs / 1000}s`;
      const ping = ['ping', '--c=1', `--timeout=${seconds}`, '--until-direct=false'];
      return (await ask([...ping, device.value.address], answerTimeoutMs + 1_000)) !== undefined;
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
