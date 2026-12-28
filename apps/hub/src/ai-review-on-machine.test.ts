import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createClaudeReviewEngine } from '@eng/claude';
import type { MachineAccess, Machines, ReviewEngine, ReviewRequest } from '@eng/core';
import { openMachines } from '@eng/machines';
import { type SshNetwork, startSshNetwork } from '@eng/testing';

// Reviews over real SSH, with a small script in the place of Claude.

const library = '.local/share/eng-system/acme/library';
let network: SshNetwork;
let machines: Machines & { close(): void };
let engine: ReviewEngine;
let laptop: MachineAccess;
let home: string;
let worktrees: string;
let headCommit: string;

const git = (cwd: string, ...args: string[]) => {
  const who = ['-c', 'user.name=Sam', '-c', 'user.email=sam@example.com'];
  const done = Bun.spawnSync(['git', ...who, ...args], { cwd });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
};

beforeAll(async () => {
  network = await startSshNetwork(['laptop']);
  machines = await openMachines({
    keyFile: join(network.folder, 'ssh-key'),
    folder: network.folder,
    home: network.home,
    tailscale: network.tailscale,
    sshPort: network.port,
    isOnHost: true,
    agents: { program: 'none', oldestVersion: '1.0.0', install: '', update: '' },
  });
  const machine = network.machine('laptop');
  home = machine.home;
  worktrees = join(home, '.local/share/eng-system/acme/review-worktrees');
  const env = { HOME: home, PATH: process.env.PATH };
  const setup = Bun.spawnSync(['sh', '-c', machines.setupScript], { env });
  if (setup.exitCode !== 0) throw new Error(setup.stderr.toString());
  const identity = await machines.directory.readIdentity('laptop');
  if (!identity.ok) throw new Error(identity.problem);
  const { hostKey } = identity.value;
  laptop = { id: 'laptop', device: 'laptop', login: { user: machine.user, hostKey } };
  engine = createClaudeReviewEngine(machines.executor);

  const checkout = join(home, 'web');
  git(home, 'init', '-q', checkout);
  await writeFile(join(checkout, 'total.ts'), 'export const total = 1;\n');
  // A hook that is part of the code, as with husky.
  await mkdir(join(checkout, '.hooks'));
  await writeFile(join(checkout, '.hooks/post-checkout'), `#!/bin/sh\ntouch '${home}/hook-ran'\n`);
  await chmod(join(checkout, '.hooks/post-checkout'), 0o755);
  git(checkout, 'add', '.');
  git(checkout, 'commit', '-qm', 'Start');
  git(checkout, 'config', 'core.hooksPath', '.hooks');
  headCommit = git(checkout, 'rev-parse', 'HEAD');
});

afterAll(async () => {
  machines.close();
  await network.stop();
});

async function putClaude(script: string) {
  await mkdir(join(home, '.local/bin'), { recursive: true });
  const program = join(home, '.local/bin/claude');
  await writeFile(program, `#!/bin/sh\n${script}\n`);
  await chmod(program, 0o755);
}

const request = (reviewId: string, onProgress = (_: string) => {}): ReviewRequest => ({
  reviewId,
  workspaceId: 'acme',
  machine: laptop,
  checkoutFolder: join(home, 'web'),
  claudeFolder: null,
  libraryFolder: library,
  reviewRules: null,
  headCommit,
  baseBranch: 'main',
  change: { title: 'Total', description: '', sourceBranch: 'total', targetBranch: 'main' },
  // Longer than a pipe holds, in more bytes than characters.
  diff: 'ž'.repeat(150_000),
  existingComments: [],
  earlierFindings: [],
  ticket: null,
  onProgress,
});

/** Starts a review that goes on until it is stopped, and tells which process it is. */
async function startEndless(reviewId: string) {
  const pidFile = join(home, `${reviewId}.pid`);
  await putClaude(`echo $$ >'${pidFile}.new'; mv '${pidFile}.new' '${pidFile}'; exec sleep 300`);
  const result = engine.review(request(reviewId));
  await until(() => Bun.file(pidFile).exists());
  return { result, pid: Number(await Bun.file(pidFile).text()) };
}

async function until(isTrue: () => boolean | Promise<boolean>) {
  for (let tries = 0; tries < 1_500; tries += 1) {
    if (await isTrue()) return;
    await Bun.sleep(10);
  }
  throw new Error('It did not happen');
}

function isAlive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

test('gives Claude the whole prompt in a clean checkout, and runs no hook of the change', async () => {
  const output = JSON.stringify({ summary: 'Fine.', verdict: 'approve', findings: [] });
  await putClaude(`cat >'${home}/prompt'; pwd >'${home}/where'; ls -A .. >'${home}/beside'
echo '{"type":"result","session_id":"s1","structured_output":${output}}'`);
  const steps: string[] = [];
  const result = await engine.review(request('whole', (step) => steps.push(step)));
  expect(result).toMatchObject({ ok: true, value: { summary: 'Fine.', sessionId: 's1' } });
  const prompt = await Bun.file(join(home, 'prompt')).text();
  expect(prompt.split('ž')).toHaveLength(150_001);
  expect(prompt).toEndWith('Respond with JSON matching the provided JSON schema.');
  expect(await Bun.file(join(home, 'where')).text()).toBe(`${worktrees}/whole\n`);
  expect(await Bun.file(join(home, 'beside')).text()).toBe('whole\n');
  expect(await Bun.file(join(home, 'hook-ran')).exists()).toBe(false);
  expect(steps).toEqual([`Checking out ${headCommit.slice(0, 7)} in a clean folder`]);
  expect(await readdir(worktrees)).toEqual([]);
});

test('cancelling ends Claude on the machine', async () => {
  const { result, pid } = await startEndless('stopped');
  expect(isAlive(pid)).toBe(true);
  await engine.cancel('stopped');
  expect(await result).toEqual({ ok: false, problem: { kind: 'cancelled' } });
  await until(() => !isAlive(pid));
  expect(await readdir(worktrees)).toEqual([]);
});

test('a machine that goes to sleep fails the review, and is tidied up by the next one', async () => {
  const { result, pid } = await startEndless('asleep');
  await network.machine('laptop').sleep();
  expect(await result).toEqual({
    ok: false,
    problem: { kind: 'machine', problem: 'no_answer' },
  });
  expect(await readdir(worktrees)).toEqual(['asleep']);
  await network.machine('laptop').wake();
  await until(() => !isAlive(pid));

  await putClaude(`echo 'Not logged in · Please run /login' >&2; exit 1`);
  expect(await engine.review(request('after'))).toEqual({
    ok: false,
    problem: {
      kind: 'failed',
      message: 'Claude is not signed in on laptop. Run claude there, sign in, and try again.',
    },
  });
  expect(await readdir(worktrees)).toEqual([]);
}, 60_000);

test('Claude ends with the hub, and a new hub removes what it left', async () => {
  const { pid } = await startEndless('orphan');
  // What a crash does to the connection: nobody says stop.
  const ssh = Bun.spawnSync(['pgrep', '-f', `^ssh .*${network.folder}`]);
  for (const id of ssh.stdout.toString().trim().split('\n')) process.kill(Number(id), 'SIGKILL');
  await until(() => !isAlive(pid));
  const fresh = createClaudeReviewEngine(machines.executor);
  await fresh.cleanUp(request('orphan'));
  expect(await readdir(worktrees)).toEqual([]);
  expect(git(join(home, 'web'), 'worktree', 'list').split('\n')).toHaveLength(1);
});

test('says what the user can do when Claude can not run', async () => {
  const messageOf = async (script: string) => {
    await putClaude(script);
    const result = await engine.review(request('problem'));
    return !result.ok && result.problem.kind === 'failed' && result.problem.message;
  };
  const limit = "You've hit your session limit · resets 3:45pm";
  const said = JSON.stringify({ type: 'result', is_error: true, result: limit });
  await writeFile(join(home, 'said'), said);
  expect(await messageOf(`cat '${home}/said'; exit 1`)).toBe(
    `Claude has no allowance left on laptop. It said: ${limit}`,
  );
  expect(await messageOf(`echo "error: unknown option '--restricted'" >&2; exit 1`)).toBe(
    'Claude Code on laptop is too old for reviews. Run claude update there and try again.',
  );
  const missing = createClaudeReviewEngine(machines.executor, { program: 'no-such-claude' });
  expect(await missing.review(request('missing'))).toMatchObject({
    problem: { message: 'Claude Code was not found on laptop. Install it there and try again.' },
  });
});
