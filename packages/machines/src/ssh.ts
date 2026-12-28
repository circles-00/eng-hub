import { readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { MachineAccess, MachineProblem } from '@eng/core';
import { toShellCommand } from './shell';

/** For the first answer. A relayed connection between two networks can take some seconds. */
const connectSeconds = 8;
const aliveSeconds = 5;
const keepSeconds = 120;

interface Options {
  keyFile: string;
  /** Holds what is known about the machines' identities. */
  folder: string;
  /** Holds the sockets of open connections. Its path must be short. */
  socketFolder: string;
  port: number;
}

type SshAccess = MachineAccess & { login: NonNullable<MachineAccess['login']> };

export function createSsh({ keyFile, folder, socketFolder, port }: Options) {
  const socketOf = (id: string) => join(socketFolder, id);

  const endCommand = (id: string) => {
    const socket = `ControlPath=${asPath(socketOf(id))}`;
    return ['ssh', '-F', 'none', '-o', socket, '-O', 'exit', id];
  };

  const pinned = new Map<string, { line: string; written: Promise<void> }>();

  /** Only when it changed, because another `ssh` may be reading the file. */
  function pin(file: string, line: string): Promise<void> {
    const before = pinned.get(file);
    if (before?.line === line) return before.written;
    const written = mkdir(dirname(file), { recursive: true, mode: 0o700 }).then(() =>
      writeFile(file, line, { mode: 0o600 }),
    );
    pinned.set(file, { line, written });
    return written;
  }

  /**
   * Nothing comes from the user's own SSH settings, keys or agent. Each machine has a file with
   * its one pinned key, so a changed key is refused, and an added one is never learned.
   */
  async function connect(machine: SshAccess, address: string, shared: boolean): Promise<string[]> {
    const file = join(folder, 'known-hosts', machine.id);
    await pin(file, `${machine.id} ${machine.login.hostKey}\n`);
    const settings = {
      BatchMode: 'yes',
      ClearAllForwardings: shared ? 'yes' : 'no',
      ConnectTimeout: connectSeconds,
      ControlMaster: shared ? 'auto' : 'no',
      ControlPath: shared ? asPath(socketOf(machine.id)) : 'none',
      ControlPersist: keepSeconds,
      ForwardAgent: 'no',
      GlobalKnownHostsFile: '/dev/null',
      HostKeyAlias: machine.id,
      IdentitiesOnly: 'yes',
      IdentityAgent: 'none',
      IdentityFile: asPath(keyFile),
      PreferredAuthentications: 'publickey',
      ServerAliveCountMax: 2,
      ServerAliveInterval: aliveSeconds,
      StrictHostKeyChecking: 'yes',
      UpdateHostKeys: 'no',
      UserKnownHostsFile: asPath(file),
    };
    return [
      ...['ssh', '-F', 'none', '-T', '-p', String(port), '-l', machine.login.user],
      ...Object.entries(settings).flatMap(([name, value]) => ['-o', `${name}=${value}`]),
      address,
    ];
  }

  return {
    async command(machine: SshAccess, address: string, words: readonly string[]) {
      return [...(await connect(machine, address, true)), toShellCommand(words)];
    },
    /** On a connection of its own, so that its end is the end of the forwarding. */
    async forward(machine: SshAccess, address: string, local: string, remote: string) {
      const [ssh = '', ...rest] = await connect(machine, address, false);
      const sockets = `${local}:${remote.replaceAll('%', '%%')}`;
      return [ssh, '-N', '-o', 'ExitOnForwardFailure=yes', '-L', sockets, ...rest];
    },
    /** Ends the shared connection. Without one it fails, which is just as good. */
    end({ id }: MachineAccess): void {
      Bun.spawn(endCommand(id), { stdio: ['ignore', 'ignore', 'ignore'] });
    },
    /** Waits, because the sockets are about to be deleted. */
    endAll(): void {
      for (const id of readdirSync(socketFolder)) {
        Bun.spawnSync(endCommand(id), { stdio: ['ignore', 'ignore', 'ignore'], timeout: 2_000 });
      }
    },
  };
}

export type Ssh = ReturnType<typeof createSsh>;

/** `ssh` reads spaces and percent signs in paths as something else. */
function asPath(path: string): string {
  if (path.includes('"')) throw new Error('SSH can not use a path with a quote in it');
  return `"${path.replaceAll('%', '%%')}"`;
}

const signs: [MachineProblem, RegExp][] = [
  ['identity_changed', /Host key verification failed|HOST IDENTIFICATION HAS CHANGED/],
  ['access_refused', /Permission denied \(|Too many authentication failures/],
  ['ssh_off', /Connection refused/],
  [
    'no_answer',
    /timed out|not responding|No route to host|unreachable|Host is down|Connection (to .* )?(closed|reset)|Broken pipe|kex_exchange/,
  ],
];

/** What went wrong with the connection. Undefined when the command itself ended with 255. */
export function connectionProblem(exitCode: number, errors: string): MachineProblem | undefined {
  if (exitCode !== 255) return undefined;
  return signs.find(([, sign]) => sign.test(errors))?.[0];
}
