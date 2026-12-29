import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GitResult, MachineAccess, MachineExecutor, WantedBranch } from '@eng/core';
import { testBranches } from '@eng/testing';
import { createBranches } from './branches';
import { runProcess } from './run-process';
import { toArguments } from './shell';
import { createWorkingCopies } from './working-copies';

// Real repositories in a home folder of its own, with a bare one as the remote.

let home: string;
let checkout: string;
let origin: string;
let colleague: string;
let head: string;
let count = 0;
const branch = 'feature/$(touch-no)';
const machine: MachineAccess = { id: 'own', device: 'hub', login: null };

const environment = () => ({
  HOME: home,
  PATH: process.env.PATH ?? '',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Sam',
  GIT_AUTHOR_EMAIL: 'sam@example.com',
  GIT_COMMITTER_NAME: 'Sam',
  GIT_COMMITTER_EMAIL: 'sam@example.com',
});

const run: MachineExecutor['run'] = (_, { input, timeoutMs, largestOutput, ...command }) =>
  runProcess(
    { words: toArguments(command), cwd: home, env: environment() },
    { input, timeoutMs: timeoutMs ?? 10_000, largestOutput: largestOutput ?? 1_000_000 },
  );
const branches = createBranches({ run });

function tryGit(folder: string, ...args: string[]) {
  return Bun.spawnSync(['git', '-C', folder, ...args], { env: environment() });
}

function git(folder: string, ...args: string[]): string {
  const result = tryGit(folder, ...args);
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

/** The remote takes a branch from a folder, so that no test ever pushes. */
function publish(folder: string, name: string) {
  const ref = `refs/heads/${name}`;
  git(origin, 'fetch', '--quiet', '--update-head-ok', folder, `+${ref}:${ref}`);
  git(folder, 'fetch', '--quiet', 'origin');
}

async function commit(folder: string, path: string, text: string) {
  await writeFile(join(folder, path), text);
  git(folder, 'add', '--all');
  git(folder, 'commit', '--quiet', '-m', `Change ${path}`);
  return git(folder, 'rev-parse', 'HEAD');
}

function unwrap<Value>(result: GitResult<Value>): Value {
  if (!result.ok) throw new Error(Bun.inspect(result.problem));
  return result.value;
}

const wanted = (more: Partial<WantedBranch> = {}): WantedBranch => ({
  ...{ checkout, branch, target: 'main', headCommit: head, inUse: [] },
  ...more,
});
const find = async (more?: Partial<WantedBranch>) =>
  unwrap(await branches.find(machine, wanted(more)));
const open = async (more?: Partial<WantedBranch>) =>
  unwrap(await branches.open(machine, { ...wanted(more), place: `acme/worktrees/fix-${count}` }));
async function openToMerge() {
  const opened = await open();
  if (!opened.ok) throw new Error(opened.problem.kind);
  const { targetCommit } = opened;
  if (!targetCommit) throw new Error('It has a target');
  return { ...opened, targetCommit };
}

/** All that could be lost: branches, stashes, what is checked out, and every file. */
async function everything() {
  const folders = git(checkout, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length));
  const states = folders.filter(existsSync).map((folder) => {
    const files = tryGit(folder, 'ls-files', '--cached', '--others').stdout.toString().split('\n');
    const texts = files.filter((path) => path && existsSync(join(folder, path)));
    return [
      git(folder, 'status', '--porcelain=v2', '--ignored'),
      ...texts.map((path) => Bun.file(join(folder, path)).text()),
    ];
  });
  return {
    folders,
    refs: git(checkout, 'for-each-ref', 'refs/heads', 'refs/stash', 'refs/tags'),
    remote: git(origin, 'for-each-ref'),
    states: await Promise.all(states.map((state) => Promise.all(state))),
  };
}

/** Whether it is asked or told to begin: it says why not, and leaves everything as it was. */
async function expectRefused(problem: object, more?: Partial<WantedBranch>) {
  const before = await everything();
  expect(await find(more)).toEqual({ ok: false, problem } as never);
  expect(await open(more)).toEqual({ ok: false, problem } as never);
  expect(await everything()).toEqual(before);
}

async function addWorktree(...more: string[]) {
  const folder = join(home, `a worktree ${count}`);
  git(checkout, 'fetch', '--quiet', 'origin');
  git(checkout, 'worktree', 'add', '--quiet', ...more, folder, branch);
  return folder;
}

beforeAll(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'eng-branches-')));
});
afterAll(() => rm(home, { recursive: true, force: true }));

async function setUp() {
  count += 1;
  origin = join(home, `origin-${count}.git`);
  checkout = join(home, `it's a $(touch no) checkout ${count}`);
  colleague = join(home, `colleague-${count}`);
  await mkdir(origin);
  git(origin, 'init', '--quiet', '--bare', '--initial-branch=main');
  git(home, 'clone', '--quiet', origin, colleague);
  git(colleague, 'checkout', '--quiet', '-B', 'main');
  await commit(colleague, '.gitignore', '.env\n');
  await commit(colleague, 'a.txt', 'one\n');
  publish(colleague, 'main');
  git(home, 'clone', '--quiet', origin, checkout);
  git(colleague, 'checkout', '--quiet', '-b', branch);
  head = await commit(colleague, 'a.txt', 'theirs\n');
  publish(colleague, branch);
  git(colleague, 'checkout', '--quiet', 'main');
  await commit(colleague, 'a.txt', 'ours\n');
  publish(colleague, 'main');
  git(colleague, 'checkout', '--quiet', branch);
}
beforeEach(setUp);

testBranches(async () => {
  await setUp();
  return {
    ...{ branches, machine, wanted: wanted(), place: `acme/worktrees/fix-${count}` },
    change: (folder) => writeFile(join(folder, 'a.txt'), 'changed\n'),
    merge: async (folder) => git(folder, 'merge', '--quiet', '-X', 'ours', 'origin/main'),
    leave: async (folder) => git(folder, 'checkout', '--quiet', '-b', 'elsewhere'),
  };
});

describe('A branch that can be worked on', () => {
  test('only on the remote: it gets a worktree on the same branch, which follows the remote', async () => {
    expect(await find()).toEqual({ ok: true, folder: null, behind: 0, ahead: 0 });
    expect(git(checkout, 'branch', '--list', branch)).toBe('');
    const opened = await open();
    if (!opened.ok) throw new Error(opened.problem.kind);
    expect(opened).toMatchObject({
      isNew: true,
      commit: head,
      folder: join(home, `.local/share/eng-system/acme/worktrees/fix-${count}`),
      targetCommit: git(colleague, 'rev-parse', 'main'),
    });
    expect(git(opened.folder, 'branch', '--show-current')).toBe(branch);
    expect(git(opened.folder, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe(`origin/${branch}`);
    expect(git(checkout, 'branch', '--show-current')).toBe('main');
  });

  test('here and behind: it is brought up to date before it gets a worktree', async () => {
    git(checkout, 'fetch', '--quiet', 'origin');
    git(checkout, 'branch', '--quiet', branch, `origin/${branch}`);
    const newest = await commit(colleague, 'b.txt', 'new\n');
    publish(colleague, branch);
    expect(await find()).toEqual({ ok: true, folder: null, behind: 1, ahead: 0 });
    expect(git(checkout, 'rev-parse', branch)).toBe(head);
    expect(await open()).toMatchObject({ ok: true, isNew: true, commit: newest });
    expect(git(checkout, 'rev-parse', branch)).toBe(newest);
  });

  test('in a worktree of the user: that one is used, brought up to date and not called new', async () => {
    const folder = await addWorktree();
    await writeFile(join(folder, '.env'), 'secret\n');
    expect(await open()).toMatchObject({ ok: true, folder, isNew: false, commit: head });
    const newest = await commit(colleague, 'b.txt', 'new\n');
    publish(colleague, branch);
    expect(await find()).toEqual({ ok: true, folder, behind: 1, ahead: 0 });
    expect(await open()).toMatchObject({ ok: true, folder, isNew: false, commit: newest });
    expect(await readFile(join(folder, '.env'), 'utf8')).toBe('secret\n');
  });

  test('in the checkout itself: that is used', async () => {
    git(checkout, 'fetch', '--quiet', 'origin');
    git(checkout, 'checkout', '--quiet', branch);
    expect(await open()).toMatchObject({ ok: true, folder: checkout, isNew: false });
    expect(git(checkout, 'worktree', 'list').split('\n')).toHaveLength(1);
  });

  test('its own worktree, when the hub stopped right after making it', async () => {
    const first = await open();
    expect(await open()).toEqual(first);
  });

  test('a branch whose name only ends the same is another one', async () => {
    git(checkout, 'branch', '--quiet', `other/${branch}`);
    git(checkout, 'worktree', 'add', '--quiet', join(home, `other-${count}`), `other/${branch}`);
    expect(await find()).toEqual({ ok: true, folder: null, behind: 0, ahead: 0 });
  });
});

describe('A branch that nothing is merged into', () => {
  const alone = { target: null };

  test('its commits that are not pushed stay, wherever it is', async () => {
    const folder = await addWorktree();
    const own = await commit(folder, 'mine.txt', 'mine\n');
    expect(await find(alone)).toEqual({ ok: true, folder, behind: 0, ahead: 1 });
    const opened = { ok: true, commit: own, targetCommit: null };
    expect(await open(alone)).toEqual({ ...opened, folder, isNew: false } as never);
    git(checkout, 'worktree', 'remove', folder);
    expect(await find(alone)).toEqual({ ok: true, folder: null, behind: 0, ahead: 1 });
    expect(await open(alone)).toMatchObject({ ...opened, isNew: true });
  });

  test('in the checkout itself, and behind: it gets the newest commits', async () => {
    git(checkout, 'fetch', '--quiet', 'origin');
    git(checkout, 'checkout', '--quiet', branch);
    const newest = await commit(colleague, 'b.txt', 'new\n');
    publish(colleague, branch);
    expect(await find(alone)).toEqual({ ok: true, folder: checkout, behind: 1, ahead: 0 });
    expect(await open(alone)).toMatchObject({ folder: checkout, isNew: false, commit: newest });
  });

  test('it needs no worktree yet, and may have all of the target', async () => {
    git(colleague, 'merge', '--quiet', '--strategy=ours', '--no-edit', 'main');
    publish(colleague, branch);
    expect(await find()).toMatchObject({ problem: { kind: 'nothing_to_merge' } });
    expect(await find(alone)).toEqual({ ok: true, folder: null, behind: 0, ahead: 0 });
    expect(await open(alone)).toMatchObject({ ok: true, isNew: true, targetCommit: null });
  });

  test('nothing is lost: not with changes, two sides, or somebody at work', async () => {
    const folder = await addWorktree();
    await expectRefused({ kind: 'in_use', folder, user: 0 }, { ...alone, inUse: [folder] });
    await commit(folder, 'mine.txt', 'mine\n');
    await commit(colleague, 'b.txt', 'new\n');
    publish(colleague, branch);
    await expectRefused({ kind: 'not_pushed', folder, ahead: 1, behind: 1 }, alone);
    await writeFile(join(folder, 'new.txt'), 'x');
    const changed = { count: 1, files: ['new.txt'] };
    await expectRefused({ kind: 'uncommitted', folder, ...changed }, alone);
  });
});

describe('Nothing is started or changed', () => {
  test('with files that are in no commit', async () => {
    const folder = await addWorktree();
    await writeFile(join(folder, 'a.txt'), 'mine\n');
    await writeFile(join(folder, 'new.txt'), 'mine\n');
    const files = ['a.txt', 'new.txt'];
    await expectRefused({ kind: 'uncommitted', folder, count: 2, files });
  });

  test('when a file that git ignores is where the merge puts another', async () => {
    const folder = await addWorktree();
    await writeFile(join(folder, '.env'), 'mine\n');
    const add = async (path: string) => {
      await mkdir(join(colleague, path, '..'), { recursive: true });
      await writeFile(join(colleague, path), 'theirs\n');
      git(colleague, 'add', '--force', path);
      git(colleague, 'commit', '--quiet', '-m', `Add ${path}`);
    };
    const replace = (...files: string[]) =>
      ({ kind: 'would_replace', folder, count: files.length, files }) as const;
    // The target has it.
    git(colleague, 'checkout', '--quiet', 'main');
    await add('.env');
    publish(colleague, 'main');
    await expectRefused(replace('.env'));
    // The target needs a folder of that name.
    git(colleague, 'rm', '--quiet', '.env');
    git(colleague, 'commit', '--quiet', '-m', 'Remove it');
    await add('.env/one');
    publish(colleague, 'main');
    await expectRefused(replace('.env'));
    // Bringing the branch up to date would.
    git(colleague, 'checkout', '--quiet', branch);
    await add('.env');
    publish(colleague, branch);
    await expectRefused(replace('.env'));
    expect(await readFile(join(folder, '.env'), 'utf8')).toBe('mine\n');
  });

  test('with commits that are not pushed', async () => {
    const folder = await addWorktree();
    await commit(folder, 'mine.txt', 'mine\n');
    await expectRefused({ kind: 'not_pushed', folder, ahead: 1, behind: 0 });
    git(checkout, 'worktree', 'remove', folder);
    await expectRefused({ kind: 'not_pushed', folder: null, ahead: 1, behind: 0 });
  });

  test('when both sides have commits of their own', async () => {
    const folder = await addWorktree();
    await commit(folder, 'mine.txt', 'mine\n');
    await commit(colleague, 'b.txt', 'new\n');
    publish(colleague, branch);
    await expectRefused({ kind: 'not_pushed', folder, ahead: 1, behind: 1 });
  });

  test('in the middle of a merge, also one without a conflict left', async () => {
    const folder = await addWorktree();
    tryGit(folder, 'merge', '--no-commit', 'origin/main');
    await expectRefused({ kind: 'unfinished', folder });
    git(folder, 'checkout', 'HEAD', '--', 'a.txt');
    await expectRefused({ kind: 'unfinished', folder });
  });

  test('in the middle of a rebase, which takes the branch off its worktree', async () => {
    const folder = await addWorktree();
    tryGit(folder, 'rebase', 'origin/main');
    expect(git(folder, 'branch', '--show-current')).toBe('');
    await expectRefused({ kind: 'unfinished', folder });
  });

  test('while somebody works in a folder of it', async () => {
    const folder = await addWorktree();
    await mkdir(join(folder, 'src'));
    const inUse = [checkout, '/nowhere', join(folder, 'src')];
    await expectRefused({ kind: 'in_use', folder, user: 2 }, { inUse });
    expect(await find({ inUse: [checkout] })).toMatchObject({ ok: true, folder });
  });

  test('when its worktree was deleted by hand', async () => {
    const folder = await addWorktree();
    await rm(folder, { recursive: true });
    await expectRefused({ kind: 'folder_gone', folder });
  });

  test('when its worktree is only a folder of the checkout by now', async () => {
    const folder = join(checkout, 'fix');
    git(checkout, 'fetch', '--quiet', 'origin');
    git(checkout, 'branch', '--quiet', branch, `origin/${branch}`);
    git(checkout, 'worktree', 'add', '--quiet', folder, branch);
    await rm(join(folder, '.git'));
    await writeFile(join(checkout, '.git/info/exclude'), 'fix\n');
    await commit(colleague, 'b.txt', 'new\n');
    // Everything of the target too, so that the branch would even fit on top of it.
    git(colleague, 'merge', '--quiet', '-X', 'ours', 'main');
    publish(colleague, branch);
    git(colleague, 'checkout', '--quiet', 'main');
    await commit(colleague, 'c.txt', 'new\n');
    publish(colleague, 'main');
    await expectRefused({ kind: 'folder_gone', folder });
    const { folder: gone, ...rest } = { folder, checkout, branch, inUse: [] };
    expect(unwrap(await branches.check(machine, { ...rest, folder: gone }))).toEqual({
      ...{ kind: 'folder_gone', folder },
    });
    const merge = { folder, branch, base: head, targetCommit: head };
    expect(await branches.readMerge(machine, merge)).toMatchObject({
      problem: { message: expect.stringContaining('is no worktree any more') },
    });
  });

  test('when another repository is where its worktree was', async () => {
    const folder = await addWorktree();
    await rm(folder, { recursive: true });
    git(home, 'clone', '--quiet', '--branch', branch, origin, folder);
    await expectRefused({ kind: 'folder_gone', folder });
  });

  test('when the remote has another branch of that name, as with a fork', async () => {
    git(colleague, 'checkout', '--quiet', '--orphan', 'elsewhere');
    const headCommit = await commit(colleague, 'fork.txt', 'x\n');
    await expectRefused({ kind: 'other_branch' }, { headCommit });
    await expectRefused({ kind: 'other_branch' }, { headCommit: '' });
    await expectRefused({ kind: 'other_branch' }, { headCommit: '--all' });
  });

  test('when the remote does not have the branch, or it has the target already', async () => {
    await expectRefused({ kind: 'not_on_remote', branch: 'gone' }, { branch: 'gone' });
    git(colleague, 'merge', '--quiet', '-X', 'ours', 'main');
    publish(colleague, branch);
    await expectRefused({ kind: 'nothing_to_merge' });
  });

  test('with a name that git would take for something else', async () => {
    for (const name of ['--upload-pack=touch no', '-b', '@{-1}', 'a..b', 'a b']) {
      await expectRefused({ kind: 'bad_name', branch: name }, { branch: name });
      await expectRefused({ kind: 'bad_name', branch: name }, { target: name });
    }
  });

  test('without the remote', async () => {
    await rm(origin, { recursive: true });
    expect(await branches.find(machine, wanted())).toMatchObject({
      ok: false,
      problem: { kind: 'git', message: expect.stringContaining('does not appear to be a git') },
    });
  });
});

test('how far a merge is comes from git', async () => {
  const { folder, commit: base, targetCommit } = await openToMerge();
  const read = async () =>
    unwrap(await branches.readMerge(machine, { folder, branch, base, targetCommit }));
  expect(await read()).toEqual({
    ...{ branch, isMerged: false, keepsCommits: true, isUnfinished: false, isPushed: true },
    ...{ hasUpstream: true, unmerged: [], withMarkers: [], uncommitted: 0 },
  });

  tryGit(folder, 'merge', 'origin/main');
  const half = { isMerged: false, isUnfinished: true, unmerged: ['a.txt'], withMarkers: ['a.txt'] };
  expect(await read()).toMatchObject(half);

  // Committed without solving it.
  git(folder, 'commit', '--quiet', '--all', '-m', 'Merge');
  expect(await read()).toMatchObject({
    ...{ isMerged: true, isUnfinished: false, unmerged: [], withMarkers: ['a.txt'] },
    ...{ uncommitted: 0, isPushed: false },
  });
  await commit(folder, 'a.txt', 'both\n=======\n');
  expect(await read()).toMatchObject({ isMerged: true, withMarkers: [], keepsCommits: true });
  publish(folder, branch);
  expect(await read()).toMatchObject({ isPushed: true });
  git(folder, 'branch', '--unset-upstream');
  expect(await read()).toMatchObject({ hasUpstream: false });
  git(folder, 'checkout', '--quiet', '--detach', 'origin/main');
  expect(await read()).toMatchObject({ branch: null, keepsCommits: false });
});

test('a file that always had such markers does not count', async () => {
  const text = '<<<<<<< a\n=======\n>>>>>>> b\n';
  head = await commit(colleague, 'how-to.md', text);
  publish(colleague, branch);
  const { folder, commit: base, targetCommit } = await openToMerge();
  const read = async () =>
    unwrap(await branches.readMerge(machine, { folder, branch, base, targetCommit }));
  expect(await read()).toMatchObject({ withMarkers: [] });
  await writeFile(join(folder, 'how-to.md'), `${text}${text}`);
  expect(await read()).toMatchObject({ withMarkers: ['how-to.md'] });
});

describe('Which files of a merge had conflicts', () => {
  const copies = createWorkingCopies({ run });
  let folder: string;
  let base: string;
  let targetCommit: string;

  const put = async (at: string, files: Record<string, string | null>) => {
    for (const [path, text] of Object.entries(files)) {
      if (text === null) git(at, 'rm', '--quiet', '-r', path);
      else {
        await mkdir(join(at, path, '..'), { recursive: true });
        await writeFile(join(at, path), text);
      }
    }
    git(at, 'add', '--all');
    git(at, 'commit', '--quiet', '-m', 'Change files');
  };

  /** Changes on both sides of files that both had, in a folder where the branch is open. */
  async function openWith(
    both: Record<string, string>,
    theirs: Record<string, string | null>,
    ours: Record<string, string | null>,
  ) {
    git(colleague, 'checkout', '--quiet', 'main');
    await put(colleague, { ...both, 'a.txt': 'one\n' });
    publish(colleague, 'main');
    git(colleague, 'checkout', '--quiet', '-B', branch);
    await put(colleague, { 'side.txt': 'of the branch\n', ...theirs });
    head = git(colleague, 'rev-parse', 'HEAD');
    publish(colleague, branch);
    git(colleague, 'checkout', '--quiet', 'main');
    await put(colleague, { 'other.txt': 'of the target\n', ...ours });
    publish(colleague, 'main');
    ({ folder, commit: base, targetCommit } = await openToMerge());
  }

  async function read() {
    const { version } = unwrap(await copies.state(machine, folder, base));
    const before = await everything();
    const found = unwrap(
      await branches.readConflicts(machine, {
        ...{ folder, base, version, targetCommit, target: 'main' },
      }),
    );
    expect(await everything()).toEqual(before);
    return found;
  }
  const left = (...paths: string[]) => paths.map((path) => ({ path, left: true }));
  const solved = (...paths: string[]) => paths.map((path) => ({ path, left: false }));

  const long = (first: string) => `${first}\n${'the same\n'.repeat(20)}`;
  const picture = (byte: string) => `\u0000PNG${byte}`;

  test('conflicts of every kind are told during the merge and after it, solved or not', async () => {
    const odd = 'src/ä "two"\nlines.txt';
    await openWith(
      {
        [odd]: 'one\n',
        'moved.txt': long('one'),
        'gone.txt': 'one\n',
        'kept.txt': 'one\n',
        'logo.png': picture('1'),
        'clean.txt': 'one\n',
      },
      {
        [odd]: 'branch\n',
        'moved.txt': null,
        'new-name.txt': long('branch'),
        'gone.txt': null,
        'kept.txt': 'branch\n',
        'logo.png': picture('2'),
      },
      {
        [odd]: 'target\n',
        'moved.txt': long('target'),
        'gone.txt': 'target\n',
        'kept.txt': null,
        'logo.png': picture('3'),
        'clean.txt': 'target\n',
      },
    );
    expect(await read()).toEqual({ ok: false, reason: 'no_merge' });

    tryGit(folder, 'merge', 'origin/main');
    const all = ['gone.txt', 'kept.txt', 'logo.png', 'new-name.txt', odd];
    expect(await read()).toEqual({ ok: true, conflicts: left(...all), changed: [], missing: [] });

    // One is solved, with the branch's own picture, which leaves no change to see.
    git(folder, 'checkout', '--quiet', '--ours', 'logo.png');
    git(folder, 'add', 'logo.png');
    expect(await read()).toMatchObject({
      conflicts: expect.arrayContaining([...solved('logo.png'), ...left('gone.txt', odd)]),
    });

    await writeFile(join(folder, odd), 'both\n');
    await writeFile(join(folder, 'new-name.txt'), long('both'));
    git(folder, 'rm', '--quiet', 'gone.txt');
    git(folder, 'add', '--all');
    const after = { ok: true, conflicts: solved(...all), changed: [], missing: ['gone.txt'] };
    expect(await read()).toEqual(after as never);
    git(folder, 'commit', '--quiet', '-m', 'Merge');
    expect(await read()).toEqual(after as never);
    publish(folder, branch);
    expect(await read()).toEqual(after as never);
  });

  test('markers that were committed are conflicts that are left', async () => {
    await openWith({ 'b.txt': 'one\n' }, { 'b.txt': 'branch\n' }, { 'b.txt': 'target\n' });
    tryGit(folder, 'merge', 'origin/main');
    git(folder, 'commit', '--quiet', '--all', '-m', 'Merge');
    expect(await read()).toMatchObject({ conflicts: left('b.txt') });
  });

  test('all that somebody changed beyond the merge is named, before and after it is committed', async () => {
    const same = { 'b.txt': 'one\n', 'undone.txt': 'one\n', 'more.txt': 'one\n', 'c.txt': 'one\n' };
    await openWith(
      same,
      { 'b.txt': 'branch\n' },
      {
        'b.txt': 'target\n',
        'undone.txt': 'target\n',
        'more.txt': 'target\n',
        'c.txt': 'target\n',
      },
    );
    // Work from before the merge counts too.
    await commit(folder, 'before.txt', 'mine\n');
    tryGit(folder, 'merge', 'origin/main');
    await writeFile(join(folder, 'b.txt'), 'both\n');
    await writeFile(join(folder, 'more.txt'), 'target and more\n');
    // What the target brought is left out, which looks like no change at all.
    await writeFile(join(folder, 'undone.txt'), 'one\n');
    await writeFile(join(folder, 'new.txt'), 'mine\n');
    git(folder, 'add', 'b.txt');
    const changed = ['before.txt', 'more.txt', 'new.txt', 'undone.txt'];
    const expected = { ok: true, conflicts: solved('b.txt'), changed, missing: [] } as const;
    expect(await read()).toEqual(expected as never);
    git(folder, 'add', '--all');
    git(folder, 'commit', '--quiet', '-m', 'Merge');
    expect(await read()).toEqual(expected as never);
    await commit(folder, 'c.txt', 'after the merge\n');
    expect(await read()).toMatchObject({
      changed: [...changed.slice(0, 1), 'c.txt', ...changed.slice(1)],
    });
  });

  test('a second merge adds its conflicts, and what it brings is nobody’s own work', async () => {
    await openWith({ 'b.txt': 'one\n' }, { 'b.txt': 'branch\n' }, { 'b.txt': 'target\n' });
    tryGit(folder, 'merge', 'origin/main');
    await commit(folder, 'b.txt', 'both\n');
    await put(colleague, { 'side.txt': 'of the target\n', 'later.txt': 'later\n' });
    publish(colleague, 'main');
    git(folder, 'fetch', '--quiet', 'origin');
    tryGit(folder, 'merge', 'origin/main');
    expect(await read()).toMatchObject({
      conflicts: [...solved('b.txt'), ...left('side.txt')],
      changed: [],
    });
  });

  test('a file where the other side has a folder', async () => {
    await openWith({}, { thing: 'a file\n' }, { 'thing/inside.txt': 'in a folder\n' });
    tryGit(folder, 'merge', 'origin/main');
    // It has the name that Git gave it there.
    expect(await read()).toMatchObject({ conflicts: left('thing~HEAD'), changed: [] });
    git(folder, 'rm', '--quiet', '-f', 'thing~HEAD');
    git(folder, 'commit', '--quiet', '-m', 'Merge');
    expect(await read()).toMatchObject({ conflicts: solved('thing'), changed: [] });
  });

  test('more than 200 files that merged by themselves are none of them', async () => {
    const files = (text: string) =>
      Object.fromEntries(Array.from({ length: 230 }, (_, at) => [`many/${at}.txt`, text]));
    await openWith(
      { ...files('one\n'), 'b.txt': 'one\n' },
      { 'b.txt': 'branch\n' },
      { ...files('target\n'), 'b.txt': 'target\n' },
    );
    tryGit(folder, 'merge', 'origin/main');
    expect(await read()).toEqual({ ok: true, conflicts: left('b.txt'), changed: [], missing: [] });
  });

  test('programs of the user for merging files are not run', async () => {
    const attributes = { '.gitattributes': '*.lock merge=again\n', 'x.lock': 'one\n' };
    await openWith(attributes, { 'x.lock': 'branch\n' }, { 'x.lock': 'target\n' });
    const ran = join(home, `ran-${count}`);
    git(checkout, 'config', 'merge.again.driver', `touch '${ran}'; echo made >%A`);
    git(folder, 'merge', '--quiet', '-m', 'Merge', 'origin/main');
    await rm(ran);
    expect(await read()).toMatchObject({ conflicts: solved('x.lock') });
    expect(existsSync(ran)).toBe(false);
  });

  test('it says why when Git can’t tell', async () => {
    await openWith({ 'b.txt': 'one\n' }, { 'b.txt': 'branch\n' }, { 'b.txt': 'target\n' });
    tryGit(folder, 'merge', '--squash', 'origin/main');
    await commit(folder, 'b.txt', 'both\n');
    expect(await read()).toEqual({ ok: false, reason: 'no_merge' });
    git(folder, 'reset', '--quiet', '--hard', 'origin/main');
    expect(await read()).toEqual({ ok: false, reason: 'rewritten' });
    git(folder, 'reset', '--quiet', '--hard', base);
    // Only a branch of its own was merged.
    git(folder, 'checkout', '--quiet', '-b', 'mine');
    await commit(folder, 'c.txt', 'mine\n');
    git(folder, 'checkout', '--quiet', branch);
    git(folder, 'merge', '--quiet', '--no-ff', '-m', 'Mine', 'mine');
    expect(await read()).toEqual({ ok: false, reason: 'no_merge' });
  });

  const bothChanged = () =>
    openWith(
      { 'b.txt': 'one\n', 'c.txt': 'one\n', 'd.txt': 'one\n' },
      { 'b.txt': 'branch\n' },
      { 'b.txt': 'target\n', 'c.txt': 'target\n', 'd.txt': 'target\n' },
    );

  test('a file whose name looks like one of Git’s is somebody’s own work', async () => {
    await bothChanged();
    tryGit(folder, 'merge', 'origin/main');
    const own = ['b.txt~', 'b.txt~HEAD', `b.txt~${targetCommit}`, `c.txt~${'0a'.repeat(20)}`];
    await put(folder, {
      'b.txt': 'both\n',
      ...Object.fromEntries(own.map((path) => [path, 'left behind\n'])),
    });
    expect(await read()).toEqual({
      ...{ ok: true, conflicts: solved('b.txt'), missing: [] },
      changed: expect.arrayContaining(own) as never,
    });
    expect(await read()).toMatchObject({ changed: { length: own.length } });
  });

  test('what comes with a branch that the agent made is its own work', async () => {
    const expected = { conflicts: solved('b.txt'), changed: ['agent-work.txt', 'c.txt'] };
    const own = { 'c.txt': 'target and more\n', 'agent-work.txt': 'mine\n' };

    // Made from the target, and then merged in its place.
    await bothChanged();
    git(folder, 'checkout', '--quiet', '--no-track', '-b', 't2', 'origin/main');
    await put(folder, own);
    git(folder, 'checkout', '--quiet', branch);
    tryGit(folder, 'merge', 't2');
    expect(await read()).toMatchObject({ ...expected, conflicts: left('b.txt') });
    await put(folder, { 'b.txt': 'both\n' });
    expect(await read()).toMatchObject(expected);

    // One of its own, and the target after that.
    git(folder, 'reset', '--quiet', '--hard', base);
    git(folder, 'checkout', '--quiet', '-B', 't2');
    await put(folder, { 'agent-work.txt': 'mine\n' });
    git(folder, 'checkout', '--quiet', branch);
    git(folder, 'merge', '--quiet', '--no-ff', '-m', 'Mine', 't2');
    tryGit(folder, 'merge', 'origin/main');
    await put(folder, { 'b.txt': 'both\n' });
    expect(await read()).toMatchObject({ ...expected, changed: ['agent-work.txt'] });

    // The other way round: the branch was merged into the target, and moved to that.
    git(folder, 'reset', '--quiet', '--hard', base);
    git(folder, 'checkout', '--quiet', '--no-track', '-B', 't2', 'origin/main');
    tryGit(folder, 'merge', branch);
    await put(folder, { 'b.txt': 'both\n', ...own });
    git(folder, 'checkout', '--quiet', branch);
    git(folder, 'merge', '--quiet', '--ff-only', 't2');
    expect(await read()).toMatchObject(expected);

    // The target got all of it, which tells nothing about who did what.
    publish(folder, branch);
    git(origin, 'update-ref', 'refs/heads/main', `refs/heads/${branch}`);
    git(folder, 'fetch', '--quiet', 'origin');
    expect(await read()).toMatchObject(expected);
  });
});

test('no name reaches a shell', () => {
  for (const folder of [home, checkout, colleague]) {
    expect(existsSync(join(folder, 'no'))).toBe(false);
    expect(existsSync(join(folder, 'touch-no'))).toBe(false);
  }
});
