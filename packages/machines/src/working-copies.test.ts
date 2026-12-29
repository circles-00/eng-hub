import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GitResult, MachineAccess, MachineExecutor, Worktree } from '@eng/core';
import { runProcess } from './run-process';
import { toArguments } from './shell';
import { createWorkingCopies } from './working-copies';

// Real repositories in a home folder of its own. Machines over SSH are tested elsewhere.

let home: string;
let checkout: string;
let origin: string;
let count = 0;
const machine: MachineAccess = { id: 'own', device: 'hub', login: null };

const run: MachineExecutor['run'] = (_, { input, timeoutMs, largestOutput, ...command }) =>
  runProcess(
    { words: toArguments(command), cwd: home, env: environment() },
    { input, timeoutMs: timeoutMs ?? 10_000, largestOutput: largestOutput ?? 1_000_000 },
  );
const copies = createWorkingCopies({ run });

const environment = () => ({
  HOME: home,
  PATH: process.env.PATH ?? '',
  GIT_CONFIG_NOSYSTEM: '1',
  // For submodules from a folder.
  GIT_ALLOW_PROTOCOL: 'file',
  GIT_AUTHOR_NAME: 'Sam',
  GIT_AUTHOR_EMAIL: 'sam@example.com',
  GIT_COMMITTER_NAME: 'Sam',
  GIT_COMMITTER_EMAIL: 'sam@example.com',
});

function git(folder: string, ...args: string[]): string {
  const result = Bun.spawnSync(['git', '-C', folder, ...args], { env: environment() });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

async function commit(folder: string, path: string, text: string, title = `Change ${path}`) {
  await writeFile(join(folder, path), text);
  git(folder, 'add', '--all');
  git(folder, 'commit', '--quiet', '-m', title);
  return git(folder, 'rev-parse', 'HEAD');
}

function unwrap<Value>(result: GitResult<Value>): Value {
  if (!result.ok) throw new Error(Bun.inspect(result.problem));
  return result.value;
}

async function addWorktree(more: { commit?: string; branch?: string; number?: number } = {}) {
  count += 1;
  const branch = `agent/work-${count}`;
  const added = unwrap(
    await copies.add(machine, {
      checkout,
      place: `acme/worktrees/work-${count}`,
      branch,
      from: { branch: 'main', commit: null, ...more },
    }),
  );
  const worktree: Worktree = { checkout, folder: added.folder, branch, keepsBranch: false };
  return { ...added, worktree };
}

beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'eng-copies-'));
});
afterAll(() => rm(home, { recursive: true, force: true }));

beforeEach(async () => {
  count += 1;
  origin = join(home, `origin-${count}.git`);
  checkout = join(home, `it's a $(touch no) checkout ${count}`);
  await mkdir(origin);
  git(origin, 'init', '--quiet', '--bare', '--initial-branch=main');
  git(home, 'clone', '--quiet', origin, checkout);
  git(checkout, 'checkout', '--quiet', '-B', 'main');
  await writeFile(join(checkout, '.gitignore'), 'node_modules/\n.env\n');
  await commit(checkout, 'a.txt', 'one\ntwo\n', 'First');
  git(checkout, 'push', '--quiet', 'origin', 'main');
});

test('a folder is found in a checkout however its path is written', async () => {
  const inside = join(checkout, 'packages', 'a');
  await mkdir(inside, { recursive: true });
  const other = join(home, 'other');
  await mkdir(other, { recursive: true });
  const short = checkout.replace(home, '~');
  const locate = async (folder: string, checkouts: string[]) =>
    unwrap(await copies.locate(machine, folder, checkouts));
  expect(await locate(short, [other, checkout])).toEqual({ isRepository: true, checkout });
  expect(await locate(inside, [short])).toEqual({ isRepository: true, checkout: short });
  expect(await locate(checkout, [other])).toEqual({ isRepository: true, checkout: null });
  expect(await locate(other, [checkout])).toEqual({ isRepository: false, checkout: null });
  expect(await copies.locate(machine, '~/nowhere', [])).toMatchObject({
    problem: { kind: 'git', message: 'The folder ~/nowhere does not exist.' },
  });
});

test('a worktree starts from the newest state of the base branch, not from the checkout', async () => {
  const colleague = join(home, `colleague-${count}`);
  git(home, 'clone', '--quiet', origin, colleague);
  const newest = await commit(colleague, 'b.txt', 'new\n');
  git(colleague, 'push', '--quiet', 'origin', 'main');
  await commit(checkout, 'mine.txt', 'mine\n');
  const { folder, commit: at, stale, worktree } = await addWorktree();
  expect({ at, stale }).toEqual({ at: newest, stale: false });
  expect(folder).toStartWith(join(home, '.local/share/eng-system/acme/worktrees/'));
  expect(git(folder, 'branch', '--show-current')).toBe(worktree.branch);
  expect(git(checkout, 'branch', '--show-current')).toBe('main');
});

test('without the remote it starts from what is there, and says so', async () => {
  await rm(origin, { recursive: true });
  const known = git(checkout, 'rev-parse', 'HEAD');
  expect(await addWorktree()).toMatchObject({ commit: known, stale: true });
});

test('a worktree for a change starts from its commit, which is fetched', async () => {
  const colleague = join(home, `colleague-${count}`);
  git(home, 'clone', '--quiet', origin, colleague);
  git(colleague, 'checkout', '--quiet', '-b', 'feature');
  const wanted = await commit(colleague, 'b.txt', 'new\n');
  git(colleague, 'push', '--quiet', 'origin', 'feature');
  expect(await addWorktree({ commit: wanted, branch: 'feature' })).toMatchObject({
    commit: wanted,
  });
});

test.each(['refs/pull/7/head', 'refs/merge-requests/7/head'])(
  'a change from a fork is fetched through %s',
  async (ref) => {
    // As with servers that give a commit only by the name of a ref.
    git(checkout, 'config', 'protocol.version', '0');
    const fork = join(home, `fork-${count}`);
    git(home, 'clone', '--quiet', origin, fork);
    const wanted = await commit(fork, 'b.txt', 'new\n');
    await commit(fork, 'c.txt', 'newer\n');
    git(fork, 'push', '--quiet', 'origin', `HEAD:${ref}`);
    const from = { branch: 'fix', commit: wanted };
    const place = `acme/worktrees/fork-${count}`;
    const add = (number?: number) =>
      copies.add(machine, {
        ...{ checkout, place, branch: `agent/fork-${count}` },
        from: number ? { ...from, number } : from,
      });
    expect(await add()).toMatchObject({ problem: { kind: 'git' } });
    expect(await add(8)).toMatchObject({ problem: { message: expect.stringContaining(wanted) } });
    expect(await add(7)).toMatchObject({ value: { commit: wanted, stale: false } });

    // The request is there, and the commit that was looked at isn't.
    const gone = 'd'.repeat(40);
    const other = { checkout, place: `${place}-gone`, branch: `agent/gone-${count}` };
    expect(
      await copies.add(machine, { ...other, from: { ...from, commit: gone, number: 7 } }),
    ).toMatchObject({ problem: { message: expect.stringContaining(gone) } });
    expect(existsSync(join(home, '.local/share/eng-system', other.place))).toBe(false);
  },
);

test('says why it can not make one', async () => {
  const from = { branch: 'nope', commit: null };
  const wanted = { checkout, place: 'acme/worktrees/x', branch: 'agent/x', from };
  expect(await copies.add(machine, wanted)).toEqual({
    ok: false,
    problem: { kind: 'git', message: 'It has no branch called nope.' },
  });
  expect(await copies.add(machine, { ...wanted, checkout: '/nowhere' })).toMatchObject({
    problem: { message: 'The folder /nowhere does not exist.' },
  });
});

test('names all that only exists in a worktree, and nothing else', async () => {
  const { folder, worktree } = await addWorktree();
  const nothing = unwrap(await copies.loss(machine, worktree));
  expect(nothing).toMatchObject({ uncommitted: [], ignored: [], commits: [], complete: true });
  await commit(folder, 'pushed.txt', 'x\n', 'Pushed');
  git(folder, 'push', '--quiet', 'origin', worktree.branch);
  await commit(folder, 'local.txt', 'x\n', 'Not\tpushed');
  await writeFile(join(folder, 'a.txt'), 'changed\n');
  await writeFile(join(folder, 'new "file".txt'), 'x\n');
  await writeFile(join(folder, '.env'), 'x\n');
  await mkdir(join(folder, 'node_modules/x'), { recursive: true });
  await writeFile(join(folder, 'node_modules/x/index.js'), 'x\n');
  const loss = unwrap(await copies.loss(machine, worktree));
  expect(loss.uncommitted.toSorted()).toEqual(['a.txt', 'new "file".txt']);
  expect(loss.ignored.toSorted()).toEqual(['.env', 'node_modules/']);
  expect(loss.commits.map(({ title }) => title)).toEqual(['Not\tpushed']);
});

test('finds commits on no branch, and leaves out those that another branch keeps', async () => {
  const { folder, worktree } = await addWorktree();
  await commit(folder, 'kept.txt', 'x\n', 'Kept');
  git(checkout, 'branch', 'keeper', worktree.branch);
  git(folder, 'checkout', '--quiet', '--detach');
  await commit(folder, 'loose.txt', 'x\n', 'Loose');
  const { commits } = unwrap(await copies.loss(machine, worktree));
  expect(commits.map(({ title }) => title)).toEqual(['Loose']);
});

test('names commits of its submodules that are nowhere else', async () => {
  const library = join(home, `library-${count}.git`);
  git(home, 'clone', '--quiet', '--bare', origin, library);
  git(checkout, 'submodule', '--quiet', 'add', library, 'a lib');
  git(checkout, 'commit', '--quiet', '-m', 'Add a library');
  const commitWithIt = git(checkout, 'rev-parse', 'HEAD');
  const { folder, worktree } = await addWorktree({ commit: commitWithIt });
  git(folder, 'submodule', '--quiet', 'update', '--init');
  const kept = { ...worktree, keepsBranch: true };
  expect(unwrap(await copies.loss(machine, kept))).toMatchObject({ commits: [], uncommitted: [] });
  await commit(join(folder, 'a lib'), 'b.txt', 'x\n', 'Only here');
  git(folder, 'commit', '--quiet', '--all', '-m', 'Use it');
  const loss = unwrap(await copies.loss(machine, kept));
  expect(loss.commits.map(({ title }) => title)).toEqual(['a lib: Only here']);
  expect(loss.uncommitted).toEqual([]);
});

test('a folder that is no worktree any more is neither looked at nor removed', async () => {
  const { folder, worktree } = await addWorktree();
  // As with a home folder that is a repository itself.
  git(home, 'init', '--quiet');
  await rm(join(folder, '.git'));
  await writeFile(join(folder, 'mine.txt'), 'mine\n');
  const refused = { problem: { message: expect.stringContaining('is no worktree any more') } };
  expect(await copies.loss(machine, worktree)).toMatchObject(refused);
  expect(await copies.remove(machine, worktree, null)).toMatchObject(refused);
  expect(existsSync(join(folder, 'mine.txt'))).toBe(true);
  git(checkout, 'worktree', 'repair');
  expect(unwrap(await copies.loss(machine, worktree)).uncommitted).toEqual(['mine.txt']);
  await rm(join(home, '.git'), { recursive: true });
});

test('removes the worktree and its branch, and nothing of the user', async () => {
  const { folder, worktree } = await addWorktree();
  await commit(folder, 'b.txt', 'x\n');
  await writeFile(join(checkout, 'mine.txt'), 'mine\n');
  const { branchCommit } = unwrap(await copies.loss(machine, worktree));
  unwrap(await copies.remove(machine, worktree, branchCommit));
  expect(existsSync(folder)).toBe(false);
  expect(git(checkout, 'branch', '--list')).toBe('* main');
  expect(existsSync(join(checkout, 'mine.txt'))).toBe(true);
  const own = { checkout, folder: checkout, branch: 'main', keepsBranch: false };
  const refused = await copies.remove(machine, own, null);
  expect(refused).toMatchObject({ ok: false, problem: { message: 'Not a worktree of the hub.' } });
});

test('keeps a branch that moved on since it was looked at', async () => {
  const { folder, worktree } = await addWorktree();
  const { branchCommit } = unwrap(await copies.loss(machine, worktree));
  await commit(folder, 'b.txt', 'x\n');
  unwrap(await copies.remove(machine, worktree, branchCommit));
  expect(git(checkout, 'branch', '--list', worktree.branch)).not.toBe('');
});

test('a branch that was there before stays, and only what it does not have is lost', async () => {
  const { folder, worktree } = await addWorktree();
  const kept = { ...worktree, keepsBranch: true };
  const tip = await commit(folder, 'b.txt', 'x\n', 'On the branch');
  expect(unwrap(await copies.loss(machine, worktree)).commits).toHaveLength(1);
  expect(unwrap(await copies.loss(machine, kept)).commits).toEqual([]);
  git(folder, 'checkout', '--quiet', '--detach');
  await commit(folder, 'c.txt', 'x\n', 'Loose');
  const loss = unwrap(await copies.loss(machine, kept));
  expect(loss.commits.map(({ title }) => title)).toEqual(['Loose']);
  unwrap(await copies.remove(machine, kept, loss.branchCommit));
  expect(existsSync(folder)).toBe(false);
  expect(git(checkout, 'rev-parse', worktree.branch)).toBe(tip);
});

test('a folder that the user deleted can still be removed', async () => {
  const { folder, worktree } = await addWorktree();
  await rm(folder, { recursive: true });
  const loss = unwrap(await copies.loss(machine, worktree));
  expect(loss).toMatchObject({ headCommit: null, uncommitted: [] });
  unwrap(await copies.remove(machine, worktree, loss.branchCommit));
  expect(git(checkout, 'branch', '--list', worktree.branch)).toBe('');
});

test('shows committed, uncommitted and new files together, and changes nothing', async () => {
  const { folder, commit: base } = await addWorktree();
  await commit(folder, 'b.txt', 'committed\n', 'Add b');
  await writeFile(join(folder, 'a.txt'), 'one\nchanged\n');
  await writeFile(join(folder, 'new.txt'), 'new\n');
  await writeFile(join(folder, '.env'), 'secret\n');
  const before = git(folder, 'status', '--porcelain');
  const state = unwrap(await copies.state(machine, folder, base));
  expect(state).toMatchObject({ base, uncommitted: true, commits: [{ title: 'Add b' }] });
  const diff = unwrap(await copies.diff(machine, folder, state.base, state.version));
  expect(diff.match(/^diff --git .*$/gm)).toEqual([
    'diff --git a/a.txt b/a.txt',
    'diff --git a/b.txt b/b.txt',
    'diff --git a/new.txt b/new.txt',
  ]);
  expect(git(folder, 'status', '--porcelain')).toBe(before);
  await writeFile(join(folder, 'a.txt'), 'later\n');
  const text = unwrap(await copies.readFile(machine, folder, state.version, 'a.txt'));
  expect(text).toBe('one\nchanged\n');
  const again = unwrap(await copies.state(machine, folder, base));
  expect(again.version).not.toBe(state.version);
});

test('no name reaches a shell', () => {
  expect(existsSync(join(home, 'no'))).toBe(false);
  expect(existsSync(join(checkout, 'no'))).toBe(false);
});
