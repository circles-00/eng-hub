import type {
  CommitLine,
  GitResult,
  MachineAccess,
  MachineExecutor,
  WorkingCopies,
} from '@eng/core';
import { createGit, networkMs, ownWorktree, partsOf, start } from './git';

const largestDiff = 30_000_000;
const mostCommits = 200;

const addWorktree = `${start}
folder=$HOME/.local/share/eng-system/$1 branch=$2 base=$3 commit=$4 stale=no number=$5
if [ "$base" = "HEAD" ]; then
  commit=$(git rev-parse --verify --quiet "HEAD^{commit}") ||
    { echo "This repository has no commits yet." >&2; exit 1; }
else
  git fetch --quiet --no-tags origin "+refs/heads/$base:refs/remotes/origin/$base" 2>/dev/null || stale=yes
  if [ -n "$commit" ]; then
    stale=no
    has_commit() { git cat-file -e "$commit^{commit}" 2>/dev/null; }
    if ! has_commit && ! said=$(git fetch --quiet --no-tags origin "$commit" 2>&1); then
      # A change from a fork is on no branch here, but both forges keep it under its number.
      for ref in \${number:+"refs/pull/$number/head" "refs/merge-requests/$number/head"}; do
        git fetch --quiet --no-tags origin "$ref" 2>/dev/null && has_commit && break
      done
      has_commit || { printf '%s\\n' "$said" >&2; exit 1; }
    fi
  else
    commit=$(git rev-parse --verify --quiet "refs/remotes/origin/$base^{commit}") ||
      commit=$(git rev-parse --verify --quiet "refs/heads/$base^{commit}") ||
      { echo "It has no branch called $base." >&2; exit 1; }
  fi
fi
(umask 077 && mkdir -p -- "$(dirname -- "$folder")") || exit 1
git worktree add --quiet --no-track -b "$branch" -- "$folder" "$commit" >&2 || exit 1
printf '%s\\n' "$stale" "$commit" "$folder"
`;

const readTips = `${start}${ownWorktree}
git rev-parse --verify --quiet "refs/heads/$2^{commit}" || echo
if [ -d "$1" ]; then need_worktree "$1"; git -C "$1" rev-parse HEAD; else echo; fi
`;

/**
 * Git keeps the submodules of a worktree with it, so their commits go too. For each submodule its
 * path after a tab, and then its commits that are on no remote.
 */
const listInSubmodules = `${start}
git submodule --quiet foreach --recursive '
  printf "\\t%s\\0" "$displaypath"
  git log -z --no-show-signature --format=%h%x09%s -n${mostCommits + 1} HEAD --branches \\
    $(git rev-parse --quiet --verify refs/stash) --not --remotes --
'
`;

/** Only the hub's own folders, whatever it is asked. A branch goes only when nobody uses it. */
const removeWorktree = `${start}${ownWorktree}
case "$1" in "$HOME/.local/share/eng-system/"*/worktrees/*) ;; *) echo "Not a worktree of the hub." >&2; exit 1 ;; esac
if [ -d "$1" ]; then need_worktree "$1"; git worktree remove --force -- "$1" || exit 1; else git worktree prune; fi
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

/** Prints whether the folder is in a repository, and which of the checkouts that is. */
const locateFolder = `${start}
top=$(git rev-parse --show-toplevel 2>/dev/null)
printf '%s\\0' "\${top:+yes}"
for checkout; do
  case "$checkout" in
    "~") path=$HOME ;;
    "~/"*) path=$HOME/\${checkout#"~/"} ;;
    *) path=$checkout ;;
  esac
  [ -n "$top" ] && [ "$top" -ef "$path" ] && { printf '%s' "$checkout"; exit 0; }
done
exit 0
`;

export function createWorkingCopies({ run }: Pick<MachineExecutor, 'run'>): WorkingCopies {
  const { read, git } = createGit({ run });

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

  async function listInside(
    machine: MachineAccess,
    folder: string,
  ): Promise<GitResult<{ commits: CommitLine[]; complete: boolean }>> {
    const listed = await read(machine, listInSubmodules, [folder]);
    if (!listed.ok) return listed;
    const commits: CommitLine[] = [];
    let path = '';
    for (const line of partsOf(listed.value)) {
      const [id = '', ...title] = line.split('\t');
      if (id) commits.push({ id, title: `${path}: ${title.join('\t')}` });
      else path = title.join('\t');
    }
    const complete = commits.length <= mostCommits;
    return { ok: true, value: { commits: commits.slice(0, mostCommits), complete } };
  }

  return {
    async add(machine, { checkout, place, branch, from }) {
      const added = await read(
        machine,
        addWorktree,
        [checkout, place, branch, from.branch, from.commit ?? '', `${from.number ?? ''}`],
        { timeoutMs: networkMs },
      );
      if (!added.ok) return added;
      const [stale, commit = '', folder = ''] = added.value.split('\n');
      return { ok: true, value: { folder, commit, stale: stale === 'yes' } };
    },

    async locate(machine, folder, checkouts) {
      const located = await read(machine, locateFolder, [folder, ...checkouts]);
      if (!located.ok) return located;
      const [isRepository, checkout] = located.value.split('\0');
      return {
        ok: true,
        value: { isRepository: isRepository === 'yes', checkout: checkout || null },
      };
    },

    async head(machine, folder) {
      const head = await git(machine, folder, ['rev-parse', '--verify', 'HEAD']);
      return head.ok ? { ok: true, value: head.value.trim() } : head;
    },

    async loss(machine, { checkout, folder, branch, keepsBranch }) {
      const tips = await read(machine, readTips, [checkout, folder, branch]);
      if (!tips.ok) return tips;
      const [branchCommit = '', headCommit = ''] = tips.value.split('\n');
      const known = [branchCommit, headCommit].filter(Boolean);
      const leaving = keepsBranch ? [] : [`--exclude=${branch}`];
      const elsewhere = ['--not', '--remotes', ...leaving, '--branches'];
      const nothing = { ok: true as const, value: { commits: [], complete: true } };
      const [commits, inside, status] = await Promise.all([
        known.length > 0 ? listCommits(machine, checkout, [...known, ...elsewhere, '--']) : nothing,
        headCommit ? listInside(machine, folder) : nothing,
        headCommit
          ? git(machine, folder, [
              ...['status', '--porcelain=v1', '-z', '--no-renames'],
              ...['--untracked-files=all', '--ignored=matching'],
            ])
          : { ok: true as const, value: '' },
      ]);
      if (!commits.ok) return commits;
      if (!inside.ok) return inside;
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
          commits: [...commits.value.commits, ...inside.value.commits],
          complete: commits.value.complete && inside.value.complete,
          uncommitted: pathsOf(false),
          ignored: pathsOf(true),
          branchCommit: branchCommit || null,
          headCommit: headCommit || null,
        },
      };
    },

    async remove(machine, { checkout, folder, branch, keepsBranch }, branchCommit) {
      const parameters = [checkout, folder, branch, (!keepsBranch && branchCommit) || ''];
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
