import { connect } from 'node:net';
import type { MachineResult } from '@eng/core';
import { runProcess } from './run-process';

const types = ['ed25519', 'ecdsa', 'rsa'];
const usualSeconds = 4;

/** Reads what SSH servers show about themselves. It never signs in. */
export function createHostKeys(port: number) {
  /** `expected` is a key of the kind to ask for first. */
  async function read(
    address: string,
    { expected, seconds = usualSeconds }: { expected?: string; seconds?: number } = {},
  ): Promise<MachineResult<string>> {
    const kind = types.find((type) => expected?.split(' ')[0]?.includes(type));
    for (const type of kind ? [kind, ...types.filter((other) => other !== kind)] : types) {
      const result = await runProcess(
        {
          words: ['ssh-keyscan', '-T', `${seconds}`, '-p', `${port}`, '-t', type, address],
          cwd: '/',
          env: { PATH: process.env.PATH ?? '' },
        },
        { timeoutMs: (seconds + 1) * 1_000, largestOutput: 100_000 },
      );
      if (!result.ok) return { ok: false, problem: 'no_answer' };
      const answer = new TextDecoder().decode(result.value.output);
      const hostKey = /^[^#\s]\S* (\S+ [A-Za-z0-9+/=]+)$/m.exec(answer)?.[1];
      if (hostKey) return { ok: true, value: hostKey };
      const isTalking = `${answer}${result.value.errors}`.includes('SSH-2.0');
      if (isTalking) continue;
      // `ssh-keyscan` doesn't tell why it found nothing.
      return { ok: false, problem: await explainSilence(address) };
    }
    return { ok: false, problem: 'failed' };
  }

  /** An SSH server that has had enough says so in place of its greeting, and hangs up. */
  function explainSilence(host: string): Promise<'ssh_off' | 'turned_away' | 'no_answer'> {
    const { promise, resolve } = Promise.withResolvers<'ssh_off' | 'turned_away' | 'no_answer'>();
    const socket = connect({ host, port });
    let said = '';
    const finish = (problem: 'ssh_off' | 'turned_away' | 'no_answer') => {
      clearTimeout(timer);
      socket.destroy();
      resolve(problem);
    };
    const timer = setTimeout(() => finish('no_answer'), 1_000);
    socket.on('data', (part) => {
      said = `${said}${part}`.slice(0, 200);
      if (said.startsWith('Not allowed at this time')) finish('turned_away');
      else if (said.includes('\n')) finish('no_answer');
    });
    socket.on('end', () => finish('no_answer'));
    socket.on('error', (error) =>
      finish('code' in error && error.code === 'ECONNREFUSED' ? 'ssh_off' : 'no_answer'),
    );
    return promise;
  }

  function knock(host: string, timeoutMs: number): Promise<'open' | 'refused' | 'silent'> {
    const { promise, resolve } = Promise.withResolvers<'open' | 'refused' | 'silent'>();
    const socket = connect({ host, port });
    const timer = setTimeout(() => finish('silent'), timeoutMs);
    const finish = (answer: 'open' | 'refused' | 'silent') => {
      clearTimeout(timer);
      socket.destroy();
      resolve(answer);
    };
    socket.on('connect', () => finish('open'));
    socket.on('error', (error) =>
      finish('code' in error && error.code === 'ECONNREFUSED' ? 'refused' : 'silent'),
    );
    return promise;
  }

  return { read, knock };
}

export type HostKeys = ReturnType<typeof createHostKeys>;
