import type {
  Command,
  MachineExecutor,
  MachineProblem,
  ReviewEngineResult,
  ReviewRun,
  RunningCommand,
} from '@eng/core';
import { whileConnected } from './launch';

const slowGitMs = 120_000;
const cleanUpMs = 30_000;
const largestFetchOutput = 5_000_000;

/**
 * Git runs programs that settings name, such as filters, hooks and `core.fsmonitor`. Many people
 * keep those in the repository, so there they are code of the change. This git reads no settings
 * of the user, the system or the environment, so that it has nothing to run.
 */
const plainGit = 'env -i PATH="$PATH" GIT_CONFIG_NOSYSTEM=1 git';

/** A repository of its own, without settings, that borrows the objects of the user's checkout. */
const makeRepository = `
${plainGit} init -q --template= --object-format="$3" "$1" &&
printf '%s\\n' "$2" >"$1/.git/objects/info/alternates"`;

const listMissing = `
${plainGit} rev-list --objects --missing=print --no-walk "$1" |
sed -n 's/^?//p'`;

/**
 * Signing in to the forge does need the user's settings. This changes nothing but the objects of
 * their repository, and runs in a folder without any code of the change, where a program that is
 * named relative to the repository does not exist.
 */
const fetchOptions = [
  ...['--stdin', '--no-tags', '--no-filter', '--refmap=', '--no-write-fetch-head', '--no-prune'],
  ...['--no-auto-maintenance', '--no-recurse-submodules'],
];
const noHooks = [
  ...['-c', 'core.hooksPath=/dev/null'],
  ...['-c', 'hook.reference-transaction.enabled=false'],
];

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

export interface AcquireHooks {
  onProgress?: ((step: string) => void) | undefined;
  onProcess?: ((process: RunningCommand | undefined) => void) | undefined;
  isCancelled?: (() => boolean) | undefined;
}

/**
 * Clean checkouts of one commit, in the workspace's own folder on a machine. A review and its
 * follow-ups share a folder, as Claude finds a conversation by the folder it was in. What a run
 * needs beside it is in a folder of the same name with a dot after it, and goes with it.
 */
export function createWorktrees(executor: MachineExecutor) {
  const inUse = new Map<string, { users: number; made: Promise<Made> }>();

  async function acquire(
    run: WorktreeOf,
    hooks?: AcquireHooks,
  ): Promise<ReviewEngineResult<Worktree>> {
    checkNames(run);
    const key = keyOf(run, run.reviewId);
    const entry = inUse.get(key) ?? { users: 0, made: make(run, hooks) };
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

  async function make(run: WorktreeOf, hooks?: AcquireHooks): Promise<Made> {
    const { machine, reviewId } = run;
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

    const made = await checkOut(run, folder, hooks);
    if (made.ok) return { ok: true, value: { home, folder } };
    await remove(run);
    return made;
  }

  async function checkOut(
    { machine, checkoutFolder, headCommit }: WorktreeOf,
    folder: string,
    hooks?: AcquireHooks,
  ): Promise<ReviewEngineResult<void>> {
    const short = headCommit.slice(0, 7);
    const located = await execute(machine, {
      program: 'git',
      args: [
        ...['rev-parse', '--path-format=absolute'],
        ...['--absolute-git-dir', '--git-path', 'objects'],
      ],
      folder: checkoutFolder,
    });
    if (!located.ok) return located;
    const [gitFolder, objects] = located.value.text.split('\n');
    if (located.value.exitCode !== 0 || !gitFolder || !objects) {
      return failed(
        `Could not read the repository in ${checkoutFolder} on ${machine.device}: ${located.value.errors}`,
      );
    }
    const format = headCommit.length === 40 ? 'sha1' : 'sha256';
    const repository = await execute(machine, {
      program: '/bin/sh',
      args: ['-c', makeRepository, 'sh', folder, objects, format],
    });
    if (!repository.ok) return repository;
    if (repository.value.exitCode !== 0) {
      return failed(`Could not prepare a clean folder: ${repository.value.errors}`);
    }

    const inside = (...args: string[]) =>
      execute(machine, {
        program: '/bin/sh',
        args: ['-c', `${plainGit} "$@"`, 'sh', ...args],
        folder,
        timeoutMs: slowGitMs,
      });
    const fromOrigin = (args: string[], input = '') =>
      executeWhileConnected(
        machine,
        {
          program: 'git',
          args: [...noHooks, `--git-dir=${gitFolder}`, ...args],
          env: { GIT_TERMINAL_PROMPT: '0' },
          folder: `${folder}/.git`,
        },
        { input, inputFile: `${folder}.fetch`, timeoutMs: slowGitMs, hooks },
      );
    const fetch = (wanted: string) => fromOrigin(['fetch', ...fetchOptions, 'origin'], wanted);

    const hasCommit = ['cat-file', '-e', `${headCommit}^{commit}`];
    let found = await inside(...hasCommit);
    if (!found.ok) return found;
    if (found.value.exitCode !== 0) {
      hooks?.onProgress?.(`Fetching commit ${short}`);
      let fetched = await fetch(headCommit);
      if (!fetched.ok) return fetched;
      if (fetched.value.exitCode !== 0) {
        // Some servers give out a commit by its name only when it is the last one of a branch.
        const heads = await fromOrigin(['ls-remote', '--heads', 'origin']);
        if (!heads.ok) return heads;
        const commits = heads.value.text.split('\n').map((line) => line.split('\t')[0]);
        if (heads.value.text !== '') fetched = await fetch(commits.join('\n'));
        if (!fetched.ok) return fetched;
      }
      found = await inside(...hasCommit);
      if (!found.ok) return found;
      if (found.value.exitCode !== 0) {
        const reason = fetched.value.errors;
        const why = reason === '' ? '' : ` Git said: ${reason}`;
        return failed(
          `Commit ${short} is not in ${checkoutFolder} on ${machine.device}, and could not be fetched.${why}`,
        );
      }
    }

    hooks?.onProgress?.(`Checking out ${short} in a clean folder`);
    const checkout = ['checkout', '-q', '--force', '--detach', headCommit];
    let added = await inside(...checkout);
    if (added.ok && added.value.exitCode !== 0) {
      // A partial clone fetches files when they are needed, which this repository can't.
      const missing = await execute(machine, {
        program: '/bin/sh',
        args: ['-c', listMissing, 'sh', headCommit],
        folder,
        timeoutMs: slowGitMs,
      });
      if (!missing.ok) return missing;
      if (missing.value.text !== '') {
        const fetched = await fetch(missing.value.text);
        if (!fetched.ok) return fetched;
        added = await inside(...checkout);
      }
    }
    if (!added.ok) return added;
    return added.value.exitCode === 0
      ? { ok: true, value: undefined }
      : failed(`Could not check out ${short}: ${added.value.errors}`);
  }

  /** What can't be removed now goes when the next review starts on this machine. */
  async function remove(run: WorktreeOf): Promise<void> {
    checkNames(run);
    await executor.run(run.machine, {
      program: '/bin/sh',
      args: ['-c', 'rm -rf -- "$1" "$1".*', 'sh', `${rootOf(run)}/${run.reviewId}`],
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

  /** Runs a slow remote git step so cancelling, timeouts or a dropped link end it on the machine. */
  async function executeWhileConnected(
    machine: WorktreeOf['machine'],
    command: Command,
    {
      input,
      inputFile,
      timeoutMs,
      hooks,
    }: { input: string; inputFile: string; timeoutMs: number; hooks?: AcquireHooks | undefined },
  ) {
    if (hooks?.isCancelled?.()) return { ok: false, problem: { kind: 'cancelled' } } as const;
    const started = await executor.stream(
      machine,
      whileConnected(command, { input, inputFile, stripGit: false }),
    );
    if (!started.ok) return machineFailed(started.problem);
    const { output, write, stop, endInput, ended } = started.value;
    hooks?.onProcess?.(started.value);
    if (hooks?.isCancelled?.()) stop();
    if (input !== '') write(input).catch(() => {});
    let isOverdue = false;
    const timer = setTimeout(() => {
      isOverdue = true;
      stop();
    }, timeoutMs);
    let tooMuch = false;
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for await (const chunk of output) {
        size += chunk.length;
        if (size > largestFetchOutput) {
          tooMuch = true;
          stop();
          break;
        }
        chunks.push(chunk);
      }
      const end = await ended;
      clearTimeout(timer);
      endInput();
      if (hooks?.isCancelled?.()) return { ok: false, problem: { kind: 'cancelled' } } as const;
      if (tooMuch) return machineFailed('too_much_output');
      if (isOverdue) return machineFailed('took_too_long');
      if (!end.ok) return machineFailed(end.problem);
      const text = new TextDecoder().decode(Buffer.concat(chunks)).trim();
      return {
        ok: true,
        value: { exitCode: end.value.exitCode, text, errors: end.value.errors.trim() },
      } as const;
    } finally {
      clearTimeout(timer);
      hooks?.onProcess?.(undefined);
    }
  }

  return { acquire, remove };
}

/** Relative to the home folder. */
export const hubFolder = '.local/share/eng-system';

const rootOf = ({ workspaceId }: WorktreeOf) => `${hubFolder}/${workspaceId}/review-worktrees`;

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
