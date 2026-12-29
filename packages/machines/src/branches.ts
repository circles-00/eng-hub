import type {
  Branches,
  BranchProblem,
  FoundBranch,
  MachineAccess,
  MachineExecutor,
  WantedBranch,
} from '@eng/core';
import { createGit, networkMs, ownWorktree, partsOf, start } from './git';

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

/** Also that it belongs to the repository of the checkout, and has the branch in `ref`. */
const answers = `
say() { printf '%s\\n' "$@"; exit 0; }
is_ours() {
  is_worktree "$1" &&
    [ "$(git -C "$1" rev-parse --path-format=absolute --git-common-dir)" -ef "$(git rev-parse --path-format=absolute --git-common-dir)" ]
}
has_branch() { [ "$(git -C "$1" symbolic-ref --quiet HEAD)" = "$ref" ]; }
# The folder, and then where others work.
say_in_use() {
  at=$1 number=0
  shift
  for used; do
    top=$(git -C "$used" rev-parse --show-toplevel 2>/dev/null) || top=$used
    [ "$top" -ef "$at" ] && say in_use "$at" "$number"
    number=$((number + 1))
  done
}
`;

/**
 * Answers with one line that says what was found, and the details in lines after it. Until \`open\`
 * it only fetches, which moves no branch of the user.
 */
const findBranch = `${start}${ownWorktree}${findUnfinished}${answers}
place=$1 branch=$2 target=$3 head=$4
shift 4
ref=refs/heads/$branch own=
[ -z "$place" ] || own=$HOME/.local/share/eng-system/$place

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
      is_ours "$path" || continue
      kept=$(git -C "$path" rev-parse --absolute-git-dir)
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
  is_ours "$at" || say folder_gone "$at"
  say_in_use "$at" "$@"
  [ -z "$unfinished" ] || say unfinished "$at"
  has_branch "$at" || say folder_gone "$at"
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

if [ -n "$folder" ]; then
  # Git replaces files that it ignores without a word. All others would show as uncommitted.
  lost=$(
    git -c core.quotePath=false diff --name-only --no-renames --diff-filter=A "$here" "$goal"
    git -c core.quotePath=false diff --name-only --no-renames --diff-filter=A "$here" "$remote"
  ) || exit 1
  lost=$(printf '%s\\n' "$lost" | sort -u | while IFS= read -r path; do
    [ -n "$path" ] || continue
    if [ -e "$folder/$path" ] || [ -L "$folder/$path" ]; then printf '%s\\n' "$path"; continue; fi
    # A file where it needs a folder.
    while case "$path" in */*) ;; *) false ;; esac; do
      path=\${path%/*}
      if [ -e "$folder/$path" ] && [ ! -d "$folder/$path" ] &&
        [ -z "$(git --literal-pathspecs -C "$folder" ls-files -- "$path")" ]; then
        printf '%s\\n' "$path"
      fi
    done
  done | sort -u)
  [ -z "$lost" ] || say would_replace "$folder" "$(printf '%s\\n' "$lost" | wc -l)" \\
    "$(printf '%s\\n' "$lost" | head -n ${filesNamed})"
fi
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
  is_ours "$folder" && has_branch "$folder" || say folder_gone "$folder"
  # Without the flag it replaces files that git ignores.
  git -C "$folder" merge --ff-only --no-overwrite-ignore --no-autostash --quiet "$remote" >&2 || exit 1
fi
is_new=no
[ "$folder" -ef "$own" ] && is_new=yes
say opened "$folder" "$is_new" "$(git -C "$folder" rev-parse HEAD)" "$goal"
`;

const checkFolder = `${start}${ownWorktree}${answers}
folder=$1 ref=refs/heads/$2
shift 2
is_ours "$folder" || say folder_gone "$folder"
say_in_use "$folder" "$@"
has_branch "$folder" || say elsewhere "$folder"
say fine
`;

const readMerge = `${start}${ownWorktree}${findUnfinished}
need_worktree "$PWD"
branch=$1 base=$2 goal=$3
git symbolic-ref --quiet --short HEAD || echo
says() { if "$@" 2>/dev/null; then echo yes; else echo no; fi; }
says git merge-base --is-ancestor "$goal" HEAD
says git merge-base --is-ancestor "$base" HEAD
says is_unfinished "$(git rev-parse --absolute-git-dir)"
says git merge-base --is-ancestor HEAD "refs/remotes/origin/$branch"
git status --porcelain --no-renames --untracked-files=all | wc -l
says git rev-parse --verify --quiet "$branch@{upstream}" | tail -n 1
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

    async check(machine, { checkout, folder, branch, inUse }) {
      const said = await read(machine, checkFolder, [checkout, folder, branch, ...inUse]);
      if (!said.ok) return said;
      const [kind = '', ...details] = said.value.split('\n');
      return { ok: true, value: kind === 'fine' ? null : problemFrom(kind, details) };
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
      const [current, isMerged, keepsCommits, isUnfinished, isPushed, uncommitted, hasUpstream] =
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
          hasUpstream: hasUpstream === 'yes',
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
    case 'elsewhere':
      return { kind, folder: first };
    case 'uncommitted':
    case 'would_replace':
      return { kind, folder: first, count: Number(second), files: others.filter(Boolean) };
    case 'not_pushed': {
      const [behind] = others;
      return { kind, folder: first || null, ahead: Number(second), behind: Number(behind) };
    }
    default:
      throw new Error(`An answer that the script does not give: ${kind}`);
  }
}
