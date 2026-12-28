import type { MachineDirectory } from '@eng/core';
import { fingerprintOf } from './hub-key';
import { runProcess } from './run-process';
import type { Tailscale } from './tailscale';

const waitSeconds = 4;

export function createDirectory(tailscale: Tailscale, sshPort: number): MachineDirectory {
  return {
    async list() {
      const devices = await tailscale.list();
      if (!devices.ok) return devices;
      return { ok: true, value: devices.value.map(({ address, ...device }) => device) };
    },

    answers: tailscale.answers,

    async readIdentity(name) {
      const device = await tailscale.find(name);
      if (!device.ok) return device;
      const { address } = device.value;
      const problem = await findProblem(address, sshPort);
      if (problem) return { ok: false, problem };
      for (const type of ['ed25519', 'ecdsa', 'rsa']) {
        const words = ['ssh-keyscan', '-T', String(waitSeconds), '-p', String(sshPort)];
        const result = await runProcess(
          {
            words: [...words, '-t', type, address],
            cwd: '/',
            env: { PATH: process.env.PATH ?? '' },
          },
          { timeoutMs: (waitSeconds + 1) * 1_000, largestOutput: 100_000 },
        );
        if (!result.ok) return { ok: false, problem: 'no_answer' };
        const answer = new TextDecoder().decode(result.value.output);
        const hostKey = /^\S+ (\S+ [A-Za-z0-9+/=]+)$/m.exec(answer)?.[1];
        if (hostKey) return { ok: true, value: { hostKey, fingerprint: fingerprintOf(hostKey) } };
      }
      return { ok: false, problem: 'failed' };
    },
  };
}

/** `ssh-keyscan` doesn't tell why it found nothing, so this looks first. */
async function findProblem(
  hostname: string,
  port: number,
): Promise<'ssh_off' | 'no_answer' | undefined> {
  const connecting = Bun.connect({ hostname, port, socket: { data() {} } }).then(
    (socket) => {
      socket.end();
      return undefined;
    },
    (error) => (error?.code === 'ECONNREFUSED' ? 'ssh_off' : 'no_answer'),
  );
  const late = Bun.sleep(waitSeconds * 1_000).then(() => 'no_answer' as const);
  return Promise.race([connecting, late]);
}
