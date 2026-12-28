import type {
  CommitLine,
  GitResult,
  MachineAccess,
  MachineExecutor,
  WorkingCopies,
} from '@eng/core';
import { script } from './shell';

const networkMs = 120_000;
const readMs = 60_000;
const largestDiff = 30_000_000;
const mostCommits = 200;

/** Git asks nobody, and leaves the index alone that others may be writing. */
const start = `
export GIT_TERMINAL_PROMPT=0 GIT_OPTIONAL_LOCKS=0
cd -- "$1" 2>/dev/null || { echo "The folder $1 does not exist." >&2; exit 1; }
shift
`;

const addWorktree = `${start}
folder=$HOME/.local/share/eng-system/$1 branch=$2 base=$3 commit=$4 stale=no
git fetch --quiet --no-tags origin "+refs/heads/$base:refs/remotes/origin/$base" 2>/dev/null || stale=yes
if [ -n "$commit" ]; then
  stale=no
  git cat-file -e "$commit^{commit}" 2>/dev/null ||
    git fetch --quiet --no-tags origin "$commit" || exit 1
else
  commit=$(git rev-parse --verify --quiet "refs/remotes/origin/$base^{commit}") ||
    commit=$(git rev-parse --verify --quiet "refs/heads/$base^{commit}") ||
    { echo "It has no branch called $base." >&2; exit 1; }
fi
(umask 077 && mkdir -p -- "$(dirname -- "$folder")") || exit 1
git worktree add --quiet --no-track -b "$branch" -- "$folder" "$commit" >&2 || exit 1
printf '%s\\n' "$stale" "$commit" "$folder"
`;

const readTips = `${start}
git rev-parse --verify --quiet "refs/heads/$2^{commit}" || echo
if [ -d "$1" ]; then git -C "$1" rev-parse HEAD; else echo; fi
`;

/** Only the hub's own folders, whatever it is asked. A branch goes only when nobody uses it. */
const removeWorktree = `${start}
case "$1" in "$HOME/.local/share/eng-system/"*/worktrees/*) ;; *) echo "Not a worktree of the hub." >&2; exit 1 ;; esac
if [ -d "$1" ]; then git worktree remove --force -- "$1" || exit 1; else git worktree prune; fi
if [ -n "$3" ] && [ "$(git rev-parse --verify --quiet "refs/heads/$2")" = "$3" ]; then
  git branch --quiet -D -- "$2"
fi
`;

/**
 * The files as they are become a tree in the repository's own storage, through a copy of the
 * index. Nothing points to it, so git cleans it up after a while.
 */
const nameState = `${start}
index=$(mktemp) && trap 'rm -f "$index"' EXIT || exit 1
cp -- "$(git rev-parse --git-path index)" "$index" 2>/dev/null || rm -f "$index"
GIT_INDEX_FILE=$index git add --all -- ':/' 2>/dev/null || { echo "Git could not read all files." >&2; exit 1; }
version=$(GIT_INDEX_FILE=$index git write-tree) || exit 1
base=$(git merge-base HEAD "$1" 2>/dev/null) || base=$1
git rev-parse "$version" "$base" HEAD 'HEAD^{tree}'
`;

export function createWorkingCopies({ run }: Pick<MachineExecutor, 'run'>): WorkingCopies {
  async function read(
    machine: MachineAccess,
    text: string,
    parameters: string[],
    options: { timeoutMs?: number; largestOutput?: number } = {},
  ): Promise<GitResult<string>> {
    const limits = { timeoutMs: readMs, ...options };
    const result = await run(machine, { ...script(text, ...parameters), ...limits });
    if (!result.ok) return { ok: false, problem: { kind: 'machine', problem: result.problem } };
    const { exitCode, output, errors } = result.value;
    if (exitCode === 0) return { ok: true, value: new TextDecoder().decode(output) };
    const message = errors.trim().split('\n').slice(-5).join('\n');
    return { ok: false, problem: { kind: 'git', message: message || 'Git did not say why.' } };
  }

  const git = (
    machine: MachineAccess,
    folder: string,
    args: string[],
    options?: { largestOutput: number },
  ) => read(machine, `${start}exec git "$@"`, [folder, ...args], options);

  /** The newest commits of a range, and whether that is all of them. */
  async function listCommits(
    machine: MachineAccess,
    folder: string,
    range: string[],
  ): Promise<GitResult<{ commits: CommitLine[]; complete: boolean }>> {
    const format = ['log', '-z', '--no-show-signature', '--format=%h%x09%s'];
    const listed = await git(machine, folder, [...format, `-n${mostCommits + 1}`, ...range]);
    if (!listed.ok) return listed;
    const commits = partsOf(listed.value).map((line) => {
      const [id = '', ...title] = line.split('\t');
      return { id, title: title.join('\t') };
    });
    const complete = commits.length <= mostCommits;
    return { ok: true, value: { commits: commits.slice(0, mostCommits), complete } };
  }

  return {
    async add(machine, { checkout, place, branch, from }) {
      const added = await read(
        machine,
        addWorktree,
        [checkout, place, branch, from.branch, from.commit ?? ''],
        { timeoutMs: networkMs },
      );
      if (!added.ok) return added;
      const [stale, commit = '', folder = ''] = added.value.split('\n');
      return { ok: true, value: { folder, commit, stale: stale === 'yes' } };
    },

    async head(machine, folder) {
      const head = await git(machine, folder, ['rev-parse', '--verify', 'HEAD']);
      return head.ok ? { ok: true, value: head.value.trim() } : head;
    },

    async loss(machine, { checkout, folder, branch }) {
      const tips = await read(machine, readTips, [checkout, folder, branch]);
      if (!tips.ok) return tips;
      const [branchCommit = '', headCommit = ''] = tips.value.split('\n');
      const known = [branchCommit, headCommit].filter(Boolean);
      const elsewhere = ['--not', '--remotes', `--exclude=${branch}`, '--branches'];
      const [commits, status] = await Promise.all([
        known.length > 0
          ? listCommits(machine, checkout, [...known, ...elsewhere, '--'])
          : { ok: true as const, value: { commits: [], complete: true } },
        headCommit
          ? git(machine, folder, [
              ...['status', '--porcelain=v1', '-z', '--no-renames'],
              ...['--untracked-files=all', '--ignored=matching'],
            ])
          : { ok: true as const, value: '' },
      ]);
      if (!commits.ok) return commits;
      if (!status.ok) return status;
      const files = partsOf(status.value).map((line) => ({
        isIgnored: line.startsWith('!!'),
        path: line.slice(3),
      }));
      const pathsOf = (wanted: boolean) =>
        files.filter(({ isIgnored }) => isIgnored === wanted).map(({ path }) => path);
      return {
        ok: true,
        value: {
          ...commits.value,
          uncommitted: pathsOf(false),
          ignored: pathsOf(true),
          branchCommit: branchCommit || null,
          headCommit: headCommit || null,
        },
      };
    },

    async remove(machine, { checkout, folder, branch }, branchCommit) {
      const parameters = [checkout, folder, branch, branchCommit ?? ''];
      const removed = await read(machine, removeWorktree, parameters);
      return removed.ok ? { ok: true, value: undefined } : removed;
    },

    async state(machine, folder, since) {
      const named = await read(machine, nameState, [folder, since]);
      if (!named.ok) return named;
      const [version = '', base = '', headCommit = '', committed] = named.value.split('\n');
      const listed = await listCommits(machine, folder, [`${base}..${headCommit}`, '--']);
      if (!listed.ok) return listed;
      const { commits } = listed.value;
      const uncommitted = version !== committed;
      return { ok: true, value: { version, base, headCommit, commits, uncommitted } };
    },

    diff: (machine, folder, from, to) =>
      git(
        machine,
        folder,
        [
          ...['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--submodule=short'],
          ...[
            '--find-renames',
            '--unified=3',
            '--src-prefix=a/',
            '--dst-prefix=b/',
            from,
            to,
            '--',
          ],
        ],
        { largestOutput: largestDiff },
      ),

    readFile: (machine, folder, version, path) =>
      git(machine, folder, ['cat-file', 'blob', `${version}:${path}`]),
  };
}

const partsOf = (text: string) => text.split('\0').filter(Boolean);
