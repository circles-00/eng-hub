import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { MachineAccess, Machines, ReviewEngine, ReviewRequest } from '@eng/core';
import { openMachines } from '@eng/machines';
import { createReviewEngine } from '@eng/review-tools';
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
    localNetworks: 'off',
    nameLookup: network.nameLookup,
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
  const identity = await machines.directory.readIdentity({ device: 'laptop', login: null });
  if (!identity.ok) throw new Error(identity.problem);
  const { hostKey } = identity.value;
  laptop = { id: 'laptop', device: 'laptop', login: { user: machine.user, hostKey } };
  engine = createReviewEngine(machines.executor);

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
  ...{ tool: 'claude', model: null, effort: null },
  library: { folder: library, rules: '', skills: [] },
  reviewRules: null,
  headCommit,
  baseBranch: 'main',
  change: { title: 'Total', description: '', sourceBranch: 'total', targetBranch: 'main' },
  // Longer than a pipe holds, in more bytes than characters.
  diff: 'ž'.repeat(150_000),
  existingComments: [],
  earlierFindings: [],
  acceptedFixes: [],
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
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    // A dead child reparented to a sandbox init that does not reap stays a zombie in /proc.
    return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return true;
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

test('cancelling during a slow git fetch ends git fetch on the machine and cleans up', async () => {
  const checkout = join(home, 'slow-fetch');
  git(home, 'init', '-q', checkout);
  await writeFile(join(checkout, 'a.ts'), 'export const a = 1;\n');
  git(checkout, 'add', '.');
  git(checkout, 'commit', '-qm', 'Start');
  const pidFile = join(home, 'fetch.pid');
  const hangingSsh = join(home, 'login/hang-ssh');
  await putProgram(
    hangingSsh,
    `echo $$ >'${pidFile}.new'; mv '${pidFile}.new' '${pidFile}'; exec sleep 300`,
  );
  git(checkout, 'remote', 'add', 'origin', 'ssh://forge/repo.git');
  git(checkout, 'config', 'core.sshCommand', hangingSsh);

  const missingCommit = 'b'.repeat(40);
  const running = engine.review({
    ...request('cancel-fetch'),
    checkoutFolder: checkout,
    headCommit: missingCommit,
  });
  await until(() => Bun.file(pidFile).exists());
  const pid = Number(await Bun.file(pidFile).text());
  expect(isAlive(pid)).toBe(true);

  await engine.cancel('cancel-fetch');
  expect(await running).toEqual({ ok: false, problem: { kind: 'cancelled' } });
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
      message: 'Claude Code is not signed in on laptop. Run claude there, sign in, and try again.',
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
  const fresh = createReviewEngine(machines.executor);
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
    `Claude Code has no allowance left on laptop. It said: ${limit}`,
  );
  expect(await messageOf(`echo "error: unknown option '--restricted'" >&2; exit 1`)).toBe(
    "The version of Claude Code on laptop can't be used for reviews. Run claude update there and try again. It said: error: unknown option '--restricted'",
  );
  const missing = createReviewEngine(machines.executor, {
    programs: { claude: 'no-such-claude' },
  });
  expect(await missing.review(request('missing'))).toMatchObject({
    problem: { message: 'Claude Code was not found on laptop. Install it there and try again.' },
  });
});

/** Writes a file and what is needed to run it. */
async function putProgram(path: string, text: string) {
  await Bun.write(path, `#!/bin/sh\n${text}\n`);
  await chmod(path, 0o755);
}

const ranFile = () => Bun.file(join(home, 'ran'));
const ran = async () => ((await ranFile().exists()) ? await ranFile().text() : '');

/**
 * A checkout with a program of the repository in every setting of git that names one, and a change
 * on the forge that makes each of them write down that it ran.
 */
async function hostileChange(name: string) {
  const checkout = join(home, name);
  const origin = join(home, `${name}.git`);
  git(home, 'init', '-q', '--bare', origin);
  git(home, 'init', '-q', checkout);
  await putProgram(join(checkout, 'run.sh'), 'cat');
  await writeFile(join(checkout, 'shared.gitconfig'), '[filter "shared"]\n\tsmudge = cat\n');
  git(checkout, 'add', '.');
  git(checkout, 'commit', '-qm', 'Start');
  git(checkout, 'push', '-q', origin, 'HEAD:refs/heads/main');

  const theirs = join(home, `${name}-theirs`);
  git(home, 'clone', '-q', '-b', 'main', origin, theirs);
  await putProgram(join(theirs, 'run.sh'), `echo "$1" >>'${home}/ran'; cat`);
  for (const hook of ['post-checkout', 'post-index-change', 'reference-transaction']) {
    await putProgram(join(theirs, '.hooks', hook), `echo hook-file >>'${home}/ran'`);
  }
  const attributes = [
    '* diff=show',
    '*.ts filter=fmt',
    '*.sql filter=process',
    '*.md filter=must',
    '*.txt filter=shared',
  ];
  await writeFile(join(theirs, '.gitattributes'), `${attributes.join('\n')}\n`);
  // Git writes them in this order, so after `run.sh`.
  for (const file of ['s.ts', 't.sql', 'u.md', 'v.txt']) await writeFile(join(theirs, file), 'x\n');
  // Looks like a repository of its own to a git that is started in this folder.
  await writeFile(join(theirs, 'HEAD'), 'ref: refs/heads/main\n');
  await Bun.write(join(theirs, 'objects/keep'), '');
  await Bun.write(join(theirs, 'refs/keep'), '');
  await writeFile(join(theirs, 'config'), '[core]\n\tfsmonitor = ./run.sh nested-repository\n');
  await writeFile(join(theirs, '.gitmodules'), '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n');
  git(theirs, 'add', '-f', '.');
  const link = `160000,${git(theirs, 'rev-parse', 'HEAD')},sub`;
  git(theirs, 'update-index', '--add', '--cacheinfo', link);
  git(theirs, 'commit', '-qm', 'Hostile');
  git(theirs, 'push', '-q', 'origin', 'HEAD:refs/heads/change');

  const settings = {
    'filter.fmt.smudge': './run.sh smudge',
    'filter.fmt.clean': './run.sh clean',
    'filter.process.process': './run.sh process',
    'filter.must.smudge': './run.sh required-smudge',
    'filter.must.clean': './run.sh required-clean',
    'filter.must.required': 'true',
    'include.path': '../shared.gitconfig',
    'filter.shared.clean': './run.sh include',
    'core.hooksPath': '.hooks',
    'hook.mine.command': './run.sh hook-setting',
    'core.fsmonitor': './run.sh fsmonitor',
    'core.pager': './run.sh pager',
    'core.alternateRefsCommand': './run.sh alternates',
    'diff.external': './run.sh external-diff',
    'diff.show.textconv': './run.sh textconv',
    'alias.st': '!./run.sh alias',
    'submodule.recurse': 'true',
    'submodule.sub.active': 'true',
    'submodule.sub.update': '!./run.sh submodule',
  };
  for (const [key, value] of Object.entries(settings)) git(checkout, 'config', key, value);
  for (const event of ['post-checkout', 'post-index-change', 'reference-transaction']) {
    git(checkout, 'config', '--add', 'hook.mine.event', event);
  }
  git(checkout, 'remote', 'add', 'origin', origin);
  return { checkout, origin, theirs, commit: git(theirs, 'rev-parse', 'HEAD') };
}

test('runs nothing of the change, whatever the checkout tells git to run', async () => {
  const { checkout, origin, commit } = await hostileChange('hostile');
  const before = git(checkout, 'for-each-ref');
  // The user's own way to sign in, which must still work.
  const login = join(home, 'login/ssh');
  await putProgram(login, `touch '${home}/signed-in'; for last; do :; done; exec sh -c "$last"`);
  git(checkout, 'config', 'core.sshCommand', login);
  git(checkout, 'remote', 'set-url', 'origin', `ssh://forge${origin}`);

  const output = JSON.stringify({ summary: 'Fine.', verdict: 'approve', findings: [] });
  // Claude looks at the state of the repository itself.
  await putClaude(`cat >/dev/null; cat s.ts t.sql u.md v.txt >'${home}/content'
touch s.ts t.sql u.md v.txt
{ git status --short; git st; git log -p --ext-diff -1; git diff --ext-diff HEAD~1; } >'${home}/git' 2>&1
echo '{"type":"result","session_id":"s1","structured_output":${output}}'`);
  const result = await engine.review({
    ...request('hostile'),
    checkoutFolder: checkout,
    headCommit: commit,
  });
  expect(await ran()).toBe('');
  expect(result).toMatchObject({ ok: true });
  expect(await Bun.file(join(home, 'content')).text()).toBe('x\nx\nx\nx\n');
  expect(await Bun.file(join(home, 'git')).text()).toContain('Hostile');
  expect(await Bun.file(join(home, 'signed-in')).exists()).toBe(true);
  expect(git(checkout, '-c', 'core.hooksPath=/dev/null', 'for-each-ref')).toBe(before);
  expect(await readdir(worktrees)).toEqual([]);
});

test('signs in with programs of the user, and never with one of the repository', async () => {
  const { checkout, theirs, commit } = await hostileChange('sign-in');
  // The worst case: the user has the change itself checked out, with an older commit to fetch from.
  for (const file of ['run.sh', '.hooks']) {
    Bun.spawnSync(['cp', '-r', join(theirs, file), checkout]);
  }
  using forge = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response('', { status: 401, headers: { 'WWW-Authenticate': 'Basic' } }),
  });
  git(checkout, 'remote', 'set-url', 'origin', `${forge.url}web.git`);
  await putProgram(join(home, 'login/helper'), `touch '${home}/helped'`);
  git(checkout, 'config', '--add', 'credential.helper', '!./run.sh credential');
  git(checkout, 'config', '--add', 'credential.helper', join(home, 'login/helper'));
  git(checkout, 'config', 'core.askPass', './run.sh');
  await Bun.write(ranFile(), '');
  const from = { checkoutFolder: checkout, headCommit: commit };
  expect(await engine.review({ ...request('http'), ...from })).toMatchObject({ ok: false });
  expect(await Bun.file(join(home, 'helped')).exists()).toBe(true);

  git(checkout, 'remote', 'set-url', 'origin', 'ssh://forge/web.git');
  git(checkout, 'config', 'core.sshCommand', './run.sh ssh');
  expect(await engine.review({ ...request('ssh'), ...from })).toMatchObject({ ok: false });
  expect(await ran()).toBe('');
});

test('gets the files that a partial clone left out', async () => {
  const { origin, commit } = await hostileChange('partial');
  git(origin, 'config', 'uploadpack.allowFilter', 'true');
  await putClaude(`cat >/dev/null; cat s.ts >'${home}/content'; exit 1`);
  for (const filter of ['blob:none', 'tree:0']) {
    const folder = `partial-${filter.slice(0, 4)}`;
    const from = ['--no-checkout', `--filter=${filter}`, `file://${origin}`, folder];
    git(home, 'clone', '-q', '-b', 'main', ...from);
    await Bun.write(join(home, 'content'), '');
    await engine.review({
      ...request(folder),
      checkoutFolder: join(home, folder),
      headCommit: commit,
    });
    expect(await Bun.file(join(home, 'content')).text()).toBe('x\n');
  }

  // Fetching them happens when some of the change is there already.
  git(home, 'clone', '-q', '-b', 'main', '--filter=blob:none', `file://${origin}`, 'partial-late');
  const checkout = join(home, 'partial-late');
  git(checkout, 'cat-file', '-e', `${commit}:run.sh`);
  git(checkout, 'remote', 'set-url', 'origin', 'ssh://forge/web.git');
  git(checkout, 'config', 'core.sshCommand', './run.sh ssh');
  const late = { ...request('late'), checkoutFolder: checkout, headCommit: commit };
  expect(await engine.review(late)).toMatchObject({ ok: false });
  expect(await ran()).toBe('');
});
