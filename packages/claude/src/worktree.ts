import type { MachineExecutor, MachineProblem, ReviewEngineResult, ReviewRun } from '@eng/core';

const slowGitMs = 120_000;
const cleanUpMs = 30_000;

/** Hooks can be files of the change itself, and run when it is checked out. */
const noHooks = ['-c', 'core.hooksPath=/dev/null'];

export type WorktreeOf = Pick<
  ReviewRun,
  'reviewId' | 'workspaceId' | 'machine' | 'checkoutFolder' | 'headCommit'
>;

interface Worktree {
  home: string;
  folder: string;
  release: () => Promise<void>;
}

type Made = ReviewEngineResult<Omit<Worktree, 'release'>>;

/**
 * Clean checkouts of one commit, in the workspace's own folder on a machine. A review and its
 * follow-ups share a folder, as Claude finds a conversation by the folder it was in.
 */
export function createWorktrees(executor: MachineExecutor) {
  const inUse = new Map<string, { users: number; made: Promise<Made> }>();

  async function acquire(
    run: WorktreeOf,
    onProgress?: (step: string) => void,
  ): Promise<ReviewEngineResult<Worktree>> {
    checkNames(run);
    const key = keyOf(run, run.reviewId);
    const entry = inUse.get(key) ?? { users: 0, made: make(run, onProgress) };
    entry.users += 1;
    inUse.set(key, entry);
    const release = async () => {
      entry.users -= 1;
      if (entry.users > 0) return;
      inUse.delete(key);
      await remove(run);
    };
    const made = await entry.made;
    if (made.ok) return { ok: true, value: { ...made.value, release } };
    entry.users -= 1;
    if (entry.users === 0) inUse.delete(key);
    return made;
  }

  async function make(run: WorktreeOf, onProgress?: (step: string) => void): Promise<Made> {
    const { machine, checkoutFolder, headCommit, reviewId } = run;
    const short = headCommit.slice(0, 7);
    const git = (args: string[], timeoutMs?: number) =>
      execute(machine, {
        program: 'git',
        args: [...noHooks, ...args],
        env: { GIT_TERMINAL_PROMPT: '0' },
        folder: checkoutFolder,
        ...(timeoutMs && { timeoutMs }),
      });

    const where = await execute(machine, { program: 'pwd' });
    if (!where.ok) return where;
    const home = where.value.text;
    const root = `${home}/${rootOf(run)}`;
    const folder = `${root}/${reviewId}`;
    const listed = await execute(machine, {
      program: '/bin/sh',
      args: ['-c', 'mkdir -p -- "$1" && ls -1A -- "$1"', 'sh', root],
    });
    if (!listed.ok) return listed;
    if (listed.value.exitCode !== 0) {
      return failed(`Could not make a folder on ${machine.device}: ${listed.value.errors}`);
    }
    // Left behind by a hub or a machine that stopped halfway.
    const leftovers = listed.value.text
      .split('\n')
      .filter((name) => name !== '' && !inUse.has(keyOf(run, name.split('.')[0] ?? '')));
    if (leftovers.length > 0) {
      const paths = leftovers.map((name) => `${root}/${name}`);
      const removed = await execute(machine, { program: 'rm', args: ['-rf', '--', ...paths] });
      if (!removed.ok) return removed;
    }

    const hasCommit = ['cat-file', '-e', `${headCommit}^{commit}`];
    let found = await git(hasCommit);
    if (!found.ok) return found;
    if (found.value.exitCode !== 0) {
      onProgress?.(`Fetching commit ${short}`);
      let reason = '';
      // Some servers give out a commit by its name, others only with its branch.
      for (const wanted of [[headCommit], []]) {
        const fetched = await git(['fetch', '--no-tags', 'origin', ...wanted], slowGitMs);
        if (!fetched.ok) return fetched;
        reason = fetched.value.errors;
        found = await git(hasCommit);
        if (!found.ok) return found;
        if (found.value.exitCode === 0) break;
      }
      if (found.value.exitCode !== 0) {
        const why = reason === '' ? '' : ` Git said: ${reason}`;
        return failed(
          `Commit ${short} is not in ${checkoutFolder} on ${machine.device}, and could not be fetched.${why}`,
        );
      }
    }

    onProgress?.(`Checking out ${short} in a clean folder`);
    await git(['worktree', 'prune']);
    const added = await git(['worktree', 'add', '--detach', folder, headCommit], slowGitMs);
    if (added.ok && added.value.exitCode === 0) return { ok: true, value: { home, folder } };
    await remove(run);
    return added.ok ? failed(`Could not check out ${short}: ${added.value.errors}`) : added;
  }

  /** What can't be removed now goes when the next review starts on this machine. */
  async function remove(run: WorktreeOf): Promise<void> {
    checkNames(run);
    await executor.run(run.machine, {
      program: '/bin/sh',
      args: [
        '-c',
        'rm -rf -- "$1" "$1".prompt-* && cd -- "$2" && git worktree prune',
        'sh',
        `${rootOf(run)}/${run.reviewId}`,
        run.checkoutFolder,
      ],
      timeoutMs: cleanUpMs,
    });
  }

  async function execute(...[machine, command]: Parameters<MachineExecutor['run']>) {
    const result = await executor.run(machine, command);
    if (!result.ok) return machineFailed(result.problem);
    const { exitCode, output, errors } = result.value;
    const text = new TextDecoder().decode(output).trim();
    return { ok: true, value: { exitCode, text, errors: errors.trim() } } as const;
  }

  return { acquire, remove };
}

const rootOf = ({ workspaceId }: WorktreeOf) =>
  `.local/share/eng-system/${workspaceId}/review-worktrees`;

const keyOf = ({ machine, workspaceId }: WorktreeOf, reviewId: string) =>
  JSON.stringify([machine.id, workspaceId, reviewId]);

/** They become paths and arguments. */
function checkNames({ workspaceId, reviewId, headCommit }: WorktreeOf): void {
  if (!/^[a-z0-9]+$/.test(workspaceId)) throw new Error(`Not a workspace ID: ${workspaceId}`);
  if (!/^[a-zA-Z0-9_-]+$/.test(reviewId)) throw new Error(`Not a review ID: ${reviewId}`);
  if (!/^[0-9a-f]{40,64}$/.test(headCommit)) throw new Error(`Not a commit: ${headCommit}`);
}

export function machineFailed(problem: MachineProblem) {
  return { ok: false, problem: { kind: 'machine', problem } } as const;
}

function failed(message: string) {
  return { ok: false, problem: { kind: 'failed', message } } as const;
}
