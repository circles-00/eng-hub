import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chmod, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { agentProgram, createAgentRuntime } from '@eng/agent-runtime';
import type { AgentTool } from '@eng/contracts';
import type { Machines } from '@eng/core';
import { openMachines } from '@eng/machines';
import { createReviewEngine } from '@eng/review-tools';
import {
  addWorldChange,
  createFakeForge,
  createFakeReviewTools,
  createForgeWorld,
  installStandInTools,
  type SshNetwork,
  startSshNetwork,
} from '@eng/testing';
import { endRunner } from './end-runner';
import { createTestHub, type TestHub } from './test-hub';

// Two projects with different rules on one machine: the whole hub, over real SSH and with the real
// runner. Only GitHub and the tools are stand-ins, and those write down what they were given.

const program = Bun.which(agentProgram.program);
if (!program) throw new Error('Install the program that keeps agents running to run these tests');

const projects = ['web', 'api'] as const;
let network: SshNetwork;
let machines: Machines & { close(): void };
let hub: TestHub;
let session: string;
let home: string;
let inside: string;
let machineId: string;
const ids: Record<string, string> = {};

const git = (cwd: string, ...args: string[]) => {
  const who = ['-c', 'user.name=Sam', '-c', 'user.email=sam@example.com'];
  const done = Bun.spawnSync(['git', ...who, ...args], { cwd });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
};

async function call(method: string, path: string, body?: unknown) {
  const response = await hub.request(method, path, { session, body });
  const text = await response.text();
  if (response.status !== 200) throw new Error(`${method} ${path}: ${text}`);
  return JSON.parse(text);
}

beforeAll(async () => {
  network = await startSshNetwork(['laptop']);
  machines = await openMachines({
    keyFile: join(network.folder, 'ssh-key'),
    folder: network.folder,
    home: network.home,
    tailscale: network.tailscale,
    localNetworks: 'off',
    nameLookup: network.nameLookup,
    sshPort: network.port,
    isOnHost: true,
    agents: agentProgram,
  });
  const laptop = network.machine('laptop');
  home = laptop.home;
  const env = { HOME: home, PATH: process.env.PATH };
  const setup = Bun.spawnSync(['sh', '-c', machines.setupScript], { env });
  if (setup.exitCode !== 0) throw new Error(setup.stderr.toString());

  const world = createForgeWorld();
  for (const name of projects) {
    const checkout = join(home, name);
    git(home, 'init', '-q', '-b', 'main', checkout);
    await writeFile(join(checkout, 'total.ts'), 'export const total = 1;\n');
    git(checkout, 'add', '.');
    git(checkout, 'commit', '-qm', 'Start');
    git(checkout, 'remote', 'add', 'origin', `git@forge.example:acme/${name}.git`);
    const headCommit = git(checkout, 'rev-parse', 'HEAD');
    world.repositories.set(`acme/${name}`, { defaultBranch: 'main', files: new Map() });
    addWorldChange(world, { repository: `acme/${name}`, title: name, headCommit });
  }
  hub = await createTestHub({
    machines,
    agentRuntime: createAgentRuntime(machines.executor),
    reviewEngine: createReviewEngine(machines.executor),
    reviewTools: createFakeReviewTools().reviewTools,
    openForge: () => createFakeForge(world),
  });
  session = await hub.setUp();
  const { id } = await call('POST', '/api/workspaces', { name: 'Work', colour: 'teal' });
  inside = `/api/w/${id}`;
  const connection = { service: 'github', label: 'GitHub', token: 'token' };
  const { id: connectionId } = await call('POST', `${inside}/connections`, connection);
  const identity = await call('GET', `${inside}/device-identity?device=laptop`);
  const login = { user: laptop.user, fingerprint: identity.fingerprint };
  machineId = (await call('POST', `${inside}/machines`, { device: 'laptop', login })).id;

  const rule = (name: string, description: string) => ({ kind: 'rule', name, description });
  await call('POST', `${inside}/library`, rule('style', 'WORKSPACE STYLE'));
  await call('POST', `${inside}/library`, rule('tests', 'WORKSPACE TESTS'));
  const skill = { kind: 'skill', name: 'deploy', description: 'WORKSPACE DEPLOY' };
  await call('POST', `${inside}/library`, skill);
  for (const name of projects) {
    const repository = `acme/${name}`;
    ids[name] = (await call('POST', `${inside}/projects`, { connectionId, repository })).id;
    const checkout = `${inside}/projects/${ids[name]}/checkouts/${machineId}`;
    await call('PUT', checkout, { folder: join(home, name) });
  }
  const web = `${inside}/projects/${ids.web}`;
  await call('POST', `${web}/library`, rule('style', 'WEB STYLE'));
  await call('PUT', `${web}/switched-items`, { kind: 'skill', name: 'deploy', on: false });
  await call('POST', `${inside}/projects/${ids.api}/library`, rule('api-only', 'API ONLY'));
}, 60_000);

afterAll(async () => {
  await hub.close();
  endRunner(`eng-${inside.split('/').at(-1)}`, home);
  machines.close();
  await network.stop();
});

async function until<Value>(find: () => Promise<Value | undefined | false>): Promise<Value> {
  for (let tries = 0; tries < 400; tries += 1) {
    const found = await find();
    if (found) return found;
    await Bun.sleep(50);
  }
  throw new Error('It did not happen');
}

/** Which of all rules and skills are in a text. */
const marksIn = (text: string) =>
  ['API ONLY', 'WEB STYLE', 'WORKSPACE DEPLOY', 'WORKSPACE STYLE', 'WORKSPACE TESTS'].filter(
    (mark) => text.includes(mark),
  );
const forWeb = ['WEB STYLE', 'WORKSPACE TESTS'];
const forApi = ['API ONLY', 'WORKSPACE DEPLOY', 'WORKSPACE STYLE', 'WORKSPACE TESTS'];

/** All that is in a folder of rules and skills. */
const readAll = (folder: string) => Bun.spawnSync(['grep', '-rh', '', folder]).stdout.toString();

test('reviews of two projects at the same time each load the rules and skills of their own', async () => {
  await mkdir(join(home, '.local/bin'), { recursive: true });
  const claude = join(home, '.local/bin/claude');
  const output = JSON.stringify({ summary: 'Fine.', verdict: 'approve', findings: [] });
  // The name of the change is in the prompt. Both are at work at the same moment.
  await writeFile(
    claude,
    `#!/bin/sh
while [ $# -gt 0 ]; do
  case $1 in --plugin-dir) plugin=$2 ;; --append-system-prompt-file) rules=$2 ;; esac
  shift
done
name=api
grep -q 'Title: web' && name=web
touch '${home}/'$name.ready
while [ ! -e '${home}/web.ready' ] || [ ! -e '${home}/api.ready' ]; do sleep 0.05; done
sleep 0.5
cat "$rules" "$plugin"/skills/*/SKILL.md >'${home}/'$name.given 2>/dev/null
echo '{"type":"result","session_id":"s-'$name'","structured_output":${output}}'
`,
  );
  await chmod(claude, 0o755);
  const { groups } = await call('GET', `${inside}/changes?list=open`);
  const changes: { id: string; repository: string }[] = groups.flatMap(
    (group: { changes: unknown[] }) => group.changes,
  );
  expect(changes).toHaveLength(2);
  const how = { machineId, tool: 'claude', model: null, effort: null };
  await call('POST', `${inside}/ai-reviews/batch`, {
    changeIds: changes.map(({ id }) => id),
    ...how,
  });
  for (const { id } of changes) {
    const review = await until(async () => {
      const { aiReview } = await call('GET', `${inside}/changes/${id}?saved=yes`);
      return aiReview.state !== 'running' && aiReview;
    });
    expect(review).toMatchObject({ state: 'finished', problem: null });
  }
  expect(marksIn(await readFile(join(home, 'web.given'), 'utf8'))).toEqual(forWeb);
  expect(marksIn(await readFile(join(home, 'api.given'), 'utf8'))).toEqual(forApi);
}, 60_000);

test.each(['claude', 'codex', 'agy'] as const)(
  '%s is given the library of the project that it works in, and keeps it',
  async (tool: AgentTool) => {
    await installStandInTools(home);
    const runner = join(home, '.local/bin', agentProgram.program);
    if (!(await Bun.file(runner).exists())) await symlink(program, runner);
    const start = async (name: string) => {
      const { id } = await call('POST', `${inside}/agents`, {
        source: { kind: 'project', projectId: ids[name] },
        ...{ projectId: ids[name], machineId, worktree: false },
        ...{ tool, model: null, permissions: 'manual', prompt: `Work on ${name}` },
      });
      const agent = await until(async () => {
        const now = await call('GET', `${inside}/agents/${id}`);
        return now.state !== 'starting' && now;
      });
      expect(agent.problem).toBeNull();
      const runs = (await readFile(join(home, `${tool}-runs.jsonl`), 'utf8')).trim().split('\n');
      const { args, cwd } = JSON.parse(runs.at(-1) ?? '');
      expect(cwd).toBe(join(home, name));
      return args as string[];
    };
    const given = (args: string[]) => {
      const option = tool === 'claude' ? '--plugin-dir' : '--add-dir';
      const folders = args.filter((_, index) => args[index - 1] === option);
      const instructions = args.find((arg) => arg.startsWith('developer_instructions='));
      if (tool === 'codex') return marksIn(instructions ?? '');
      return marksIn(folders.map(readAll).join('\n'));
    };
    const web = await start('web');
    expect(given(web)).toEqual(forWeb);
    const api = await start('api');
    expect(given(api)).toEqual(forApi);
    // The first one still runs, and reads the same as before.
    expect(given(web)).toEqual(forWeb);
  },
  60_000,
);
