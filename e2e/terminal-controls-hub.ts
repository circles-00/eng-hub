import { Database } from 'bun:sqlite';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createLogger } from '../apps/hub/src/logger';
import { agentProgram } from '../packages/agent-runtime/src/index';
import { installStandInTools } from '../packages/testing/src/index';

// The real hub with real sessions on this computer. Their sockets and their home are in the folder
// of the test, so the sessions of whoever runs it are never reached, also not the usual one.

export type Command =
  /** Puts a project in a workspace without asking a forge. Returns its folder. */
  | { do: 'project'; workspaceId: string }
  /** Asks the runner itself. Without a workspace, in the session that the user has by themselves. */
  | { do: 'ask'; workspaceId?: string; args: string[] };

const home = process.env.HOME ?? '';
if (!home.includes('eng-e2e-')) throw new Error('This only runs in the folder of a test');
const sockets = join(home, 'run');
await mkdir(sockets, { mode: 0o700 });
await installStandInTools(home);
const programs = join(home, '.local/bin');
const runner = Bun.which(agentProgram.program);
if (!runner) throw new Error('Install the program that keeps agents running to run these tests');
await symlink(runner, join(programs, agentProgram.program));
await writeFile(join(home, '.bashrc'), 'PS1="$ "\n');
const { LANG = 'C.UTF-8' } = process.env;
// Without the folders where the user's own coding tools are.
const PATH = `${programs}:/usr/bin:/bin`;
const environment = { HOME: home, XDG_RUNTIME_DIR: sockets, PATH, LANG, SHELL: '/bin/bash' };

const hub = Bun.spawn(
  [process.execPath, new URL('../apps/hub/src/main.ts', import.meta.url).pathname],
  {
    env: { ...process.env, ...environment, HUB_TAILSCALE: '/bin/false' },
    stdio: ['ignore', 'inherit', 'inherit'],
  },
);

function ask(session: string | undefined, args: string[]): string {
  const { stdout } = Bun.spawnSync([runner ?? '', ...args], {
    cwd: home,
    env: { ...environment, ...(session && { HC_SESSION: session }) },
  });
  return stdout.toString();
}

async function addProject(workspaceId: string): Promise<string> {
  const folder = join(home, 'storefront');
  await mkdir(folder);
  const make = 'git init -q && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m one';
  Bun.spawnSync(['sh', '-c', make], { cwd: folder, env: environment });
  const file = join(process.env.HUB_DATA_DIR ?? '', 'workspaces', workspaceId, 'workspace.sqlite');
  using database = new Database(file);
  const item = {
    ...{ id: 'storefront', connectionId: 'none', service: 'github', baseBranch: 'main' },
    repository: 'northwind/storefront',
    url: 'https://github.com/northwind/storefront',
    ...{ jiraKeys: [], checkouts: {} },
  };
  database.run('INSERT INTO projects (id, item) VALUES (?, ?)', [item.id, JSON.stringify(item)]);
  return folder;
}

const control = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const command = (await request.json()) as Command;
    if (command.do === 'project') return Response.json(await addProject(command.workspaceId));
    const { workspaceId, args } = command;
    return Response.json(ask(workspaceId && `eng-${workspaceId}`, args));
  },
});
createLogger('info').info({ control: control.url.origin }, 'terminals are ready');

process.once('SIGTERM', () => hub.kill('SIGTERM'));
await hub.exited;
// The hub also starts the usual session by looking into it.
const started = await readdir(join(sockets, 'herdr-core')).catch(() => []);
for (const file of started.filter((name) => name.endsWith('.sock'))) {
  const session = file.slice(0, -'.sock'.length);
  const { terminals = [] } = JSON.parse(ask(session, ['ls', '--json']) || '{}');
  for (const { address } of terminals) ask(session, ['kill', address]);
  ask(session, ['server', 'stop']);
}
process.exit(0);
