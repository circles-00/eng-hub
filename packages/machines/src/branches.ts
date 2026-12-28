import type {
  BranchProblem,
  Branches,
  FoundBranch,
  MachineAccess,
  MachineExecutor,
  WantedBranch,
} from '@eng/core';
import { createGit, networkMs, partsOf, start } from './git';

const filesNamed = 5;

/** What git keeps while a merge, a rebase or something like it is under way. */
const findUnfinished = `
is_unfinished() {
  for part in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD BISECT_LOG rebase-merge rebase-apply sequencer; do
    [ -e "$1/$part" ] && return 0
  done
  return 1
}
`;

/**
 * Answers with one line that says what was found, and the details in lines after it. Until \`open\`
 * it only fetches, which moves no branch of the user.
 */
const findBranch = `${start}${findUnfinished}
place=$1 branch=$2 target=$3 head=$4
shift 4
ref=refs/heads/$branch own=
[ -z "$place" ] || own=$HOME/.local/share/eng-system/$place
say() { printf '%s\\n' "$@"; exit 0; }

for name in "$branch" "$target"; do
  [ -n "$name" ] && [ "$(git check-ref-format --branch "$name" 2>/dev/null)" = "$name" ] ||
    say bad_name "$name"
done
said=$(git fetch --quiet --no-tags origin "+$ref:refs/remotes/origin/$branch" \\
  "+refs/heads/$target:refs/remotes/origin/$target" 2>&1) || {
  for name in "$branch" "$target"; do
    git ls-remote --exit-code origin "refs/heads/$name" >/dev/null 2>&1
    [ $? = 2 ] && say not_on_remote "$name"
  done
  printf '%s\\n' "$said" >&2
  exit 1
}
remote=$(git rev-parse --verify --quiet "refs/remotes/origin/$branch^{commit}") || exit 1
goal=$(git rev-parse --verify --quiet "refs/remotes/origin/$target^{commit}") || exit 1
case "$head" in ''|*[!0-9a-f]*) say other_branch ;; esac
git merge-base --is-ancestor "$head" "$remote" 2>/dev/null || say other_branch
git merge-base --is-ancestor "$goal" "$remote" && say nothing_to_merge

folder= unfinished=
while IFS= read -r line; do
  case "$line" in
    "worktree "*)
      path=\${line#worktree }
      kept=$(git -C "$path" rev-parse --absolute-git-dir 2>/dev/null) || continue
      # A rebase takes the branch off its worktree until it is done, and so does a bisect.
      for held in rebase-merge/head-name rebase-apply/head-name BISECT_START; do
        case "$(cat "$kept/$held" 2>/dev/null)" in "$ref"|"$branch") unfinished=$path ;; esac
      done ;;
    "branch $ref") folder=$path ;;
  esac
done <<LIST
$(git worktree list --porcelain)
LIST
at=\${folder:-$unfinished}

if [ -n "$at" ]; then
  [ -d "$at" ] || say folder_gone "$at"
  top=$(git -C "$at" rev-parse --show-toplevel) || exit 1
  number=0
  for used; do
    [ "$(git -C "$used" rev-parse --show-toplevel 2>/dev/null)" = "$top" ] && say in_use "$at" "$number"
    number=$((number + 1))
  done
  [ -z "$unfinished" ] || say unfinished "$at"
  is_unfinished "$(git -C "$at" rev-parse --absolute-git-dir)" && say unfinished "$at"
  changed=$(git -C "$at" status --porcelain --no-renames --untracked-files=all) || exit 1
  [ -z "$changed" ] || say uncommitted "$at" "$(printf '%s\\n' "$changed" | wc -l)" \\
    "$(printf '%s\\n' "$changed" | head -n ${filesNamed} | cut -c 4-)"
fi

ahead=0 behind=0
if here=$(git rev-parse --verify --quiet "$ref^{commit}"); then
  ahead=$(git rev-list --count "$remote..$here") && behind=$(git rev-list --count "$here..$remote") || exit 1
fi
[ "$ahead" = 0 ] || say not_pushed "$folder" "$ahead" "$behind"
[ -n "$own" ] || say found "$folder" "$behind"

if [ -z "$folder" ]; then
  (umask 077 && mkdir -p -- "$(dirname -- "$own")") || exit 1
  if [ -n "$here" ]; then
    [ "$behind" = 0 ] || git update-ref -m "Fast-forward to origin" "$ref" "$remote" "$here" || exit 1
    git worktree add --quiet -- "$own" "$branch" >&2 || exit 1
  else
    git worktree add --quiet --track -b "$branch" -- "$own" "refs/remotes/origin/$branch" >&2 || exit 1
  fi
  folder=$own
elif [ "$behind" != 0 ]; then
  # Without the flag it replaces files that git ignores.
  git -C "$folder" merge --ff-only --no-overwrite-ignore --no-autostash --quiet "$remote" >&2 || exit 1
fi
is_new=no
[ "$folder" -ef "$own" ] && is_new=yes
say opened "$folder" "$is_new" "$(git -C "$folder" rev-parse HEAD)" "$goal"
`;

const readMerge = `${start}${findUnfinished}
branch=$1 base=$2 goal=$3
git symbolic-ref --quiet --short HEAD || echo
says() { if "$@" 2>/dev/null; then echo yes; else echo no; fi; }
says git merge-base --is-ancestor "$goal" HEAD
says git merge-base --is-ancestor "$base" HEAD
says is_unfinished "$(git rev-parse --absolute-git-dir)"
says git merge-base --is-ancestor HEAD "refs/remotes/origin/$branch"
git status --porcelain --no-renames --untracked-files=all | wc -l
`;

/** Git ends with 1 when it finds none. */
const countMarkers = `${start}
[ -n "$1" ] || set -- --untracked
git grep --no-color -c -I -z -E -e '^(<<<<<<<|>>>>>>>)( |$)' "$1" -- ':/' || [ $? = 1 ]
`;

export function createBranches({ run }: Pick<MachineExecutor, 'run'>): Branches {
  const { read, git } = createGit({ run });

  const look = (machine: MachineAccess, wanted: WantedBranch, place: string) =>
    read(
      machine,
      findBranch,
      [wanted.checkout, place, wanted.branch, wanted.target, wanted.headCommit, ...wanted.inUse],
      { timeoutMs: networkMs },
    );

  /** How many lines are markers, by path. Without a commit, in the files as they are now. */
  async function markersIn(machine: MachineAccess, folder: string, commit = '') {
    const found = await read(machine, countMarkers, [folder, commit]);
    if (!found.ok) return found;
    const counts = [...found.value.matchAll(/([^\0]+)\0(\d+)\n/g)];
    // Git writes the commit and a colon in front of each path.
    const prefix = commit ? commit.length + 1 : 0;
    const value = new Map(counts.map(([, path = '', n]) => [path.slice(prefix), Number(n)]));
    return { ok: true as const, value };
  }

  return {
    async find(machine, wanted) {
      const said = await look(machine, wanted, '');
      if (!said.ok) return said;
      const [kind = '', ...details] = said.value.split('\n');
      const [folder = '', behind] = details;
      const value: FoundBranch =
        kind === 'found'
          ? { ok: true, folder: folder || null, behind: Number(behind) }
          : { ok: false, problem: problemFrom(kind, details) };
      return { ok: true, value };
    },

    async open(machine, wanted) {
      const said = await look(machine, wanted, wanted.place);
      if (!said.ok) return said;
      const [kind = '', ...details] = said.value.split('\n');
      if (kind !== 'opened') {
        return { ok: true, value: { ok: false, problem: problemFrom(kind, details) } };
      }
      const [folder = '', isNew, commit = '', targetCommit = ''] = details;
      const value = { ok: true as const, folder, isNew: isNew === 'yes', commit, targetCommit };
      return { ok: true, value };
    },

    async readMerge(machine, { folder, branch, base, targetCommit }) {
      const [facts, unmerged, now, before, target] = await Promise.all([
        read(machine, readMerge, [folder, branch, base, targetCommit]),
        git(machine, folder, ['diff', '--name-only', '--diff-filter=U', '-z']),
        markersIn(machine, folder),
        markersIn(machine, folder, base),
        markersIn(machine, folder, targetCommit),
      ]);
      if (!facts.ok) return facts;
      if (!unmerged.ok) return unmerged;
      if (!now.ok) return now;
      if (!before.ok) return before;
      if (!target.ok) return target;
      const [current, isMerged, keepsCommits, isUnfinished, isPushed, uncommitted] =
        facts.value.split('\n');
      const hadMarkers = (path: string) =>
        Math.max(before.value.get(path) ?? 0, target.value.get(path) ?? 0);
      return {
        ok: true,
        value: {
          branch: current || null,
          isMerged: isMerged === 'yes',
          keepsCommits: keepsCommits === 'yes',
          isUnfinished: isUnfinished === 'yes',
          unmerged: partsOf(unmerged.value),
          withMarkers: [...now.value]
            .filter(([path, count]) => count > hadMarkers(path))
            .map(([path]) => path),
          uncommitted: Number(uncommitted),
          isPushed: isPushed === 'yes',
        },
      };
    },
  };
}

function problemFrom(kind: string, details: string[]): BranchProblem {
  const [first = '', second = '', ...others] = details;
  switch (kind) {
    case 'bad_name':
    case 'not_on_remote':
      return { kind, branch: first };
    case 'other_branch':
    case 'nothing_to_merge':
      return { kind };
    case 'in_use':
      return { kind, folder: first, user: Number(second) };
    case 'unfinished':
    case 'folder_gone':
      return { kind, folder: first };
    case 'uncommitted':
      return { kind, folder: first, count: Number(second), files: others.filter(Boolean) };
    case 'not_pushed': {
      const [behind] = others;
      return { kind, folder: first || null, ahead: Number(second), behind: Number(behind) };
    }
    default:
      throw new Error(`An answer that the script does not give: ${kind}`);
  }
}
