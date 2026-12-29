import { existsSync, readdirSync } from 'node:fs';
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
  /** One for each way to a machine, so that a dead connection is not used after a switch. */
  const socketOf = (id: string, address: string) => `${id}.${Bun.hash.crc32(address).toString(36)}`;

  const endCommand = (socket: string) => {
    const path = `ControlPath=${asPath(join(socketFolder, socket))}`;
    return ['ssh', '-F', 'none', '-o', path, '-O', 'exit', 'machine'];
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
  async function connect(machine: SshAccess, address: string): Promise<string[]> {
    const { id, login } = machine;
    // They become the name of a file and a line in it, and can come from an imported workspace.
    if (!/^[\w-]+$/.test(id) || !/^\S+ [A-Za-z0-9+/=]+$/.test(login.hostKey)) {
      throw new Error('Not the ID and host key of a machine');
    }
    const file = join(folder, 'known-hosts', id);
    await pin(file, `${id} ${login.hostKey}\n`);
    const settings = {
      BatchMode: 'yes',
      ClearAllForwardings: 'yes',
      ConnectTimeout: connectSeconds,
      ControlMaster: 'auto',
      ControlPath: asPath(join(socketFolder, socketOf(machine.id, address))),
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
    /** Whether a signed-in connection to this address is kept open. It may be dead by now. */
    isOpen: ({ id }: Pick<MachineAccess, 'id'>, address: string) =>
      existsSync(join(socketFolder, socketOf(id, address))),
    async command(machine: SshAccess, address: string, words: readonly string[]) {
      return [...(await connect(machine, address)), toShellCommand(words)];
    },
    end({ id }: MachineAccess): void {
      for (const socket of readdirSync(socketFolder)) {
        if (!socket.startsWith(`${id}.`)) continue;
        Bun.spawn(endCommand(socket), { stdio: ['ignore', 'ignore', 'ignore'] });
      }
    },
    /** Waits, because the sockets are about to be deleted. */
    endAll(): void {
      for (const socket of readdirSync(socketFolder)) {
        Bun.spawnSync(endCommand(socket), {
          stdio: ['ignore', 'ignore', 'ignore'],
          timeout: 2_000,
        });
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
