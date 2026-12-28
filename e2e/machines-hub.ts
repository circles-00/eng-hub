import { Database } from 'bun:sqlite';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createLogger } from '../apps/hub/src/logger';
import { startSshNetwork } from '../packages/testing/src/index';

// The real hub on networks that only exist in this process, with real SSH servers.
// Tests act on the machines through a second port.

export type Command =
  | { do: 'run' | 'write'; machine: string; path?: string; text: string }
  | { do: 'read'; machine: string; path: string }
  | { do: 'tailscale'; state: 'Running' | 'Stopped' | 'missing' }
  | { do: 'move'; machine: string; address: string }
  | { do: 'sleep' | 'wake' | 'reinstall' | 'fingerprint'; machine: string }
  /** Puts a project in a workspace without asking a forge. */
  | { do: 'project'; workspaceId: string; repository: string };

const network = await startSshNetwork(['work-laptop', 'home-server', 'spare'], {
  onTailscale: ['work-laptop', 'home-server'],
});
const environment = {
  ...process.env,
  HOME: network.home,
  HUB_TAILSCALE: network.tailscale,
  HUB_LOCAL_NETWORK: network.localNetworks.join(),
  // Where the stand-in for `avahi-resolve` is.
  PATH: `${network.folder}:${process.env.PATH}`,
  HUB_SSH_PORT: String(network.port),
};
const hub = Bun.spawn(['bun', new URL('../apps/hub/src/main.ts', import.meta.url).pathname], {
  env: environment,
  stdio: ['ignore', 'inherit', 'inherit'],
});

async function run(command: Command): Promise<unknown> {
  if (command.do === 'project') return addProject(command.workspaceId, command.repository);
  if (command.do === 'tailscale') return network.setTailscale(command.state);
  const machine = network.machine(command.machine);
  switch (command.do) {
    case 'run': {
      const { stdout } = Bun.spawnSync(['sh', '-c', command.text], {
        env: { HOME: machine.home, PATH: process.env.PATH },
      });
      return stdout.toString();
    }
    case 'write': {
      const file = join(machine.home, command.path ?? '');
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, command.text);
      if (command.text.startsWith('#!')) await chmod(file, 0o755);
      return null;
    }
    case 'read':
      return readFile(join(machine.home, command.path), 'utf8').catch(() => null);
    case 'fingerprint': {
      const key = join(machine.home, '../host-key.pub');
      return Bun.spawnSync(['ssh-keygen', '-lf', key]).stdout.toString().split(' ')[1];
    }
    case 'move':
      return machine.moveTo(command.address);
    case 'sleep':
      return machine.sleep();
    case 'wake':
      return machine.wake();
    case 'reinstall':
      return machine.changeIdentity();
  }
}

function addProject(workspaceId: string, repository: string): void {
  const file = join(process.env.HUB_DATA_DIR ?? '', 'workspaces', workspaceId, 'workspace.sqlite');
  using database = new Database(file);
  const item = {
    id: repository,
    connectionId: 'none',
    service: 'github',
    repository,
    url: `https://github.com/${repository}`,
    baseBranch: 'main',
    jiraKeys: [],
    checkouts: {},
  };
  database.run('INSERT INTO projects (id, item) VALUES (?, ?)', [item.id, JSON.stringify(item)]);
}

const control = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: async (request) => Response.json((await run((await request.json()) as Command)) ?? null),
});
createLogger('info').info({ control: control.url.origin }, 'machines are ready');

process.once('SIGTERM', () => hub.kill('SIGTERM'));
await hub.exited;
await network.stop();
process.exit(0);
