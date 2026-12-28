import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';

export interface SshMachine {
  name: string;
  /** Its user's home folder, inside the test's own folder. */
  home: string;
  user: string;
  /** Freezes it as a closed laptop does: open connections stay, and nothing answers. */
  sleep(): Promise<void>;
  wake(): Promise<void>;
  /** As after a new installation. */
  changeIdentity(): Promise<void>;
  turnSshOff(): Promise<void>;
  turnSshOn(): Promise<void>;
  /** Gives it another address on the local network, as a router does. Null takes it off. */
  moveTo(address: string | null): Promise<void>;
}

interface NetworkOptions {
  /** Which machines are on Tailscale. All of them without this. */
  onTailscale?: readonly string[];
}

/**
 * Tailscale and a local network for tests: programs that answer like `tailscale` and
 * `avahi-resolve`, and real SSH servers on addresses that lead back to this computer. Each has
 * its own keys and home folder, and nothing outside `folder` is read or written.
 */
export async function startSshNetwork(
  names: readonly string[],
  { onTailscale = names }: NetworkOptions = {},
) {
  const folder = await mkdtemp(join(tmpdir(), 'eng-net-'));
  const port = freePort();
  const machines = await Promise.all(
    names.map((name, index) => startMachine(folder, name, index + 2, port)),
  );
  const home = join(folder, 'hub-home');
  await mkdir(home);
  const tailscale = await writeTailscale(
    folder,
    machines.filter(({ name }) => onTailscale.includes(name)),
  );
  const nameLookup = await writeNameLookup(folder);

  return {
    folder,
    port,
    /** The program to use as `tailscale`. */
    tailscale: tailscale.program,
    setTailscale: tailscale.set,
    /** The addresses that machines have beside those on Tailscale. The first has 127.0.1.2. */
    localNetworks: ['127.0.1.0/28'],
    /** The program to use as `avahi-resolve`. Machines are called `<name>.local`. */
    nameLookup,
    /** The hub's own computer, which is called `hub`. */
    home,
    machine(name: string): SshMachine {
      const machine = machines.find((candidate) => candidate.name === name);
      if (!machine) throw new Error(`No machine called ${name}`);
      return machine;
    },
    async stop() {
      await Promise.all(machines.map((machine) => machine.stop()));
      await rm(folder, { recursive: true, force: true });
    },
  };
}

export type SshNetwork = Awaited<ReturnType<typeof startSshNetwork>>;

async function startMachine(network: string, name: string, number: number, port: number) {
  const address = `127.0.0.${number}`;
  const folder = join(network, name);
  const home = join(folder, 'home');
  await mkdir(home, { recursive: true });
  const hostKey = join(folder, 'host-key');
  const asleep = join(folder, 'asleep');
  let server: Bun.Subprocess | undefined;

  const makeKey = async () => {
    await rm(hostKey, { force: true });
    await rm(`${hostKey}.pub`, { force: true });
    const made = Bun.spawnSync(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', hostKey]);
    if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  };
  await makeKey();
  const config = join(folder, 'sshd_config');
  const writeConfig = (local: string | null) =>
    writeFile(
      config,
      `ListenAddress ${address}:${port}
${local ? `ListenAddress ${local}:${port}` : ''}
HostKey ${hostKey}
PidFile none
UsePAM no
PerSourcePenalties no
StrictModes no
PasswordAuthentication no
KbdInteractiveAuthentication no
AuthorizedKeysFile ${home}/.ssh/authorized_keys
SetEnv HOME=${home}
ForceCommand cd "$HOME" && exec "$SHELL" -c "$SSH_ORIGINAL_COMMAND"
`,
    );

  async function moveTo(local: string | null) {
    if (server) await turnSshOff();
    await writeConfig(local);
    await writeFile(join(folder, 'local-address'), local ?? '');
    await turnSshOn();
  }

  async function turnSshOn() {
    server = Bun.spawn(['/usr/bin/sshd', '-D', '-e', '-f', config], {
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    for (let tries = 0; tries < 200; tries += 1) {
      if (await accepts(address, port)) return;
      await Bun.sleep(10);
    }
    throw new Error(`The SSH server of ${name} did not start`);
  }

  /** The server and one process for each connection, but nothing a user started. */
  async function signal(name: NodeJS.Signals) {
    if (!server) return;
    for (const pid of [server.pid, ...(await childrenOf(server.pid))]) {
      try {
        process.kill(pid, name);
      } catch {
        // It ended meanwhile.
      }
    }
  }

  async function turnSshOff() {
    await signal('SIGCONT');
    await signal('SIGTERM');
    await server?.exited;
    server = undefined;
  }

  await moveTo(`127.0.1.${number}`);
  return {
    name,
    address,
    home,
    user: userInfo().username,
    turnSshOn,
    turnSshOff,
    moveTo,
    async sleep() {
      await writeFile(asleep, '');
      await signal('SIGSTOP');
    },
    async wake() {
      await signal('SIGCONT');
      await rm(asleep, { force: true });
    },
    async changeIdentity() {
      await turnSshOff();
      await makeKey();
      await turnSshOn();
    },
    stop: turnSshOff,
  } satisfies SshMachine & { address: string; stop(): Promise<void> };
}

async function writeTailscale(folder: string, machines: { name: string; address: string }[]) {
  const node = (name: string, address: string) => ({
    DNSName: `${name}.tail0000.ts.net.`,
    OS: 'linux',
    // As the real one does for minutes after a device went to sleep.
    Online: true,
    TailscaleIPs: [address],
  });
  const status = {
    BackendState: 'Running',
    MagicDNSSuffix: 'tail0000.ts.net',
    Self: node('hub', '127.0.0.1'),
    Peer: Object.fromEntries(
      machines.map(({ name, address }) => [`nodekey:${name}`, node(name, address)]),
    ),
  };
  const file = join(folder, 'status.json');
  /** `missing` is as if it was never installed. */
  async function set(state: 'Running' | 'Stopped' | 'NeedsLogin' | 'missing') {
    await writeFile(file, JSON.stringify({ ...status, BackendState: state }));
    if (state === 'missing') await rm(program);
    else await writeProgram();
  }
  const program = join(folder, 'tailscale');
  const sleeping = machines.map(
    ({ name, address }) => `  ${address}) asleep=${folder}/${name}/asleep ;;`,
  );
  const writeProgram = () =>
    writeFile(
      program,
      `#!/bin/sh
if [ "$1" = status ]; then exec cat '${folder}/status.json'; fi
for address in "$@"; do :; done
case "$address" in
${sleeping.join('\n')}
esac
if [ -e "$asleep" ]; then sleep 1; echo "no reply" >&2; exit 1; fi
echo pong
`,
      { mode: 0o700 },
    );
  await set('Running');
  return { program, set };
}

async function writeNameLookup(folder: string): Promise<string> {
  const program = join(folder, 'avahi-resolve');
  await writeFile(
    program,
    `#!/bin/sh
for wanted in "$@"; do :; done
for file in '${folder}'/*/local-address; do
  machine=\${file%/local-address}
  [ -e "$machine/asleep" ] && continue
  name=\${machine##*/}.local
  address=$(cat "$file")
  if [ "$wanted" = "$address" ]; then printf '%s\\t%s\\n' "$address" "$name"; exit; fi
  if [ "$wanted" = "$name" ]; then printf '%s\\t%s\\n' "$name" "$address"; exit; fi
done
echo "Failed to resolve" >&2
`,
    { mode: 0o700 },
  );
  return program;
}

function freePort(): number {
  const probe = Bun.listen({ hostname: '127.0.0.2', port: 0, socket: { data() {} } });
  probe.stop(true);
  return probe.port;
}

async function accepts(hostname: string, port: number): Promise<boolean> {
  try {
    const socket = await Bun.connect({ hostname, port, socket: { data() {} } });
    socket.end();
    return true;
  } catch {
    return false;
  }
}

async function childrenOf(pid: number): Promise<number[]> {
  const text = await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8').catch(() => '');
  const children = text.trim().split(' ').filter(Boolean).map(Number);
  const deeper = await Promise.all(children.map(childrenOf));
  return [...children, ...deeper.flat()];
}
