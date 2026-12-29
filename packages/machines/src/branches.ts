import type {
  Branches,
  BranchProblem,
  FoundBranch,
  MachineAccess,
  MachineExecutor,
  UnknownConflicts,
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

for name in "$branch" \${target:+"$target"}; do
  [ -n "$name" ] && [ "$(git check-ref-format --branch "$name" 2>/dev/null)" = "$name" ] ||
    say bad_name "$name"
done
said=$(git fetch --quiet --no-tags origin "+$ref:refs/remotes/origin/$branch" \\
  \${target:+"+refs/heads/$target:refs/remotes/origin/$target"} 2>&1) || {
  for name in "$branch" \${target:+"$target"}; do
    git ls-remote --exit-code origin "refs/heads/$name" >/dev/null 2>&1
    [ $? = 2 ] && say not_on_remote "$name"
  done
  printf '%s\\n' "$said" >&2
  exit 1
}
remote=$(git rev-parse --verify --quiet "refs/remotes/origin/$branch^{commit}") || exit 1
goal=
if [ -n "$target" ]; then
  goal=$(git rev-parse --verify --quiet "refs/remotes/origin/$target^{commit}") || exit 1
fi
case "$head" in ''|*[!0-9a-f]*) say other_branch ;; esac
git merge-base --is-ancestor "$head" "$remote" 2>/dev/null || say other_branch
[ -n "$goal" ] && git merge-base --is-ancestor "$goal" "$remote" && say nothing_to_merge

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
[ "$ahead" = 0 ] || { [ -z "$target" ] && [ "$behind" = 0 ]; } ||
  say not_pushed "$folder" "$ahead" "$behind"

if [ -n "$folder" ]; then
  # Git replaces files that it ignores without a word. All others would show as uncommitted.
  lost=$(
    [ -z "$goal" ] ||
      git -c core.quotePath=false diff --name-only --no-renames --diff-filter=A "$here" "$goal"
    [ "$behind" = 0 ] ||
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
[ -n "$own" ] || say found "$folder" "$behind" "$ahead"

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
at=\${1:---untracked}
shift
git grep --no-color -c -I -z -E -e '^(<<<<<<<|>>>>>>>)( |$)' "$at" -- "$@" || [ $? = 1 ]
`;

/** Paths go on the command line, which has a limit. With more than this, all files are searched. */
const longestPaths = 50_000;

/**
 * Does the merges since `base` again, only in the repository's own storage, and compares what comes
 * out with what is there. So nobody has to remember which files had conflicts.
 *
 * What was merged can also be a branch with the agent's own work. So only the newest commit of the
 * target that is in there says what the target brought, and all else is somebody's own work.
 *
 * It answers with one line, and then lists of paths with an empty one between them: with conflicts,
 * not as Git merged them, there in `version`, and unmerged now. The line has that commit, and then
 * all that were merged.
 */
const readConflicts = `${start}${ownWorktree}
need_worktree "$PWD"
base=$1 version=$2 goal=$3 target=$4
say() { echo "$1"; exit 0; }
is_in() { git merge-base --is-ancestor "$1" "$2"; }
is_in "$base" HEAD || say rewritten
heads=$(git rev-parse HEAD && { cat "$(git rev-parse --git-path MERGE_HEAD)" 2>/dev/null || :; }) || exit 1

# Once the target has the branch itself, it no longer tells what it brought.
newer=
if [ -n "$target" ]; then
  newer=$(git rev-parse --verify --quiet "refs/remotes/origin/$target^{commit}") || newer=
  [ -z "$newer" ] || ! is_in "$base" "$newer" || newer=
fi
brought=
for tip in $goal $newer; do
  for head in $heads; do
    common=$(git merge-base "$head" "$tip") || continue
    if [ -z "$brought" ] || is_in "$brought" "$common"; then brought=$common; fi
  done
done
[ -n "$brought" ] && ! is_in "$brought" "$base" || say no_merge

# Programs that the user has for merging some files are not run. Those files count as conflicts.
export GIT_CONFIG_COUNT=0
while IFS= read -r name; do
  [ -n "$name" ] || continue
  export "GIT_CONFIG_KEY_$GIT_CONFIG_COUNT=$name" "GIT_CONFIG_VALUE_$GIT_CONFIG_COUNT=false"
  GIT_CONFIG_COUNT=$((GIT_CONFIG_COUNT + 1))
done <<LIST
$(git config --name-only --get-regexp '^merge\\..*\\.driver$')
LIST

kept=$(mktemp -d) && trap 'rm -rf "$kept"' EXIT || exit 1
: >"$kept/conflicts"
again() {
  git merge-tree --write-tree -z --name-only --no-messages "$1" "$2" >"$kept/out"
  case $? in 0|1) ;; 129) say old_git ;; *) exit 1 ;; esac
  merged=$(tr '\\0' '\\n' <"$kept/out" | head -n 1)
  tail -c "+$((\${#merged} + 2))" "$kept/out" >>"$kept/conflicts"
}
again "$base" "$brought"
git diff --name-only --no-renames -z "$merged" "$version" >"$kept/changed" || exit 1

# Git itself makes no merge of more than two that has conflicts.
merges=$(git rev-list --merges --max-parents=2 --parents HEAD --not "$base" "$brought") || exit 1
set -- $heads
[ $# != 2 ] || merges="$merges
now $1 $2"
sides="$base $brought"
while read -r merge ours theirs; do
  [ -n "$merge" ] || continue
  again "$ours" "$theirs"
  sides="$sides $ours $theirs"
done <<LIST
$merges
LIST

echo "told $sides"
cat "$kept/conflicts"
printf '\\0'
cat "$kept/changed"
printf '\\0'
cat "$kept/conflicts" "$kept/changed" >"$kept/all"
[ ! -s "$kept/all" ] || xargs -0 git ls-tree -z --name-only "$version" -- <"$kept/all" || exit 1
printf '\\0'
git diff --name-only --diff-filter=U -z
`;

export function createBranches({ run }: Pick<MachineExecutor, 'run'>): Branches {
  const { read, git } = createGit({ run });

  const look = (machine: MachineAccess, wanted: WantedBranch, place: string) =>
    read(
      machine,
      findBranch,
      [
        wanted.checkout,
        place,
        wanted.branch,
        wanted.target ?? '',
        wanted.headCommit,
        ...wanted.inUse,
      ],
      { timeoutMs: networkMs },
    );

  /** How many lines are markers, by path. Without a commit, in the files as they are now. */
  async function markersIn(
    machine: MachineAccess,
    folder: string,
    commit = '',
    paths: readonly string[] = [],
  ) {
    const named = paths.map((path) => `:(top,literal)${path}`);
    const isShort = named.join().length < longestPaths;
    const where = named.length > 0 && isShort ? named : [':/'];
    const found = await read(machine, countMarkers, [folder, commit, ...where]);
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
      const [folder = '', behind, ahead] = details;
      const value: FoundBranch =
        kind === 'found'
          ? { ok: true, folder: folder || null, behind: Number(behind), ahead: Number(ahead) }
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
      const [folder = '', isNew, commit = '', goal] = details;
      const value = {
        ...{ ok: true as const, folder, isNew: isNew === 'yes', commit },
        targetCommit: goal || null,
      };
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

    async readConflicts(machine, { folder, base, version, targetCommit, target }) {
      const said = await read(machine, readConflicts, [
        ...[folder, base, version, targetCommit, target ?? ''],
      ]);
      if (!said.ok) return said;
      const [answer = ''] = said.value.split('\n', 1);
      const [kind, ...sides] = answer.split(' ');
      if (kind !== 'told') return { ok: true, value: { ok: false, reason: reasonFrom(answer) } };

      const lists: string[][] = [[]];
      for (const path of said.value.slice(answer.length + 1).split('\0')) {
        if (path) lists.at(-1)?.push(path);
        else lists.push([]);
      }
      const [conflicted = [], different = [], there = [], unmerged = []] = lists;
      // Where a folder is in the way of a file, Git names the file after the side that it is from:
      // by its commit in a merge that is done again, and by a branch in the user's folder.
      const besideFolder = new Map<string, string>();
      for (const path of conflicted) {
        const side = sides.find((each) => path.endsWith(`~${each}`));
        if (side) besideFolder.set(path, path.slice(0, -side.length - 1));
      }
      const isNow = (path: string) =>
        unmerged.some((each) => each.startsWith(`${path}~`) && !conflicted.includes(each));
      const paths = [
        ...new Set([
          ...conflicted
            .map((path) => besideFolder.get(path) ?? path)
            .filter((path) => ![...besideFolder.values()].includes(path) || !isNow(path)),
          ...unmerged,
        ]),
      ];
      const changed = different.filter((path) => there.includes(path) || !besideFolder.has(path));
      const commits = paths.length > 0 ? [version, base, sides[1] ?? ''] : [];
      const counts: Map<string, number>[] = [];
      for (const found of await Promise.all(
        commits.map((commit) => markersIn(machine, folder, commit, paths)),
      )) {
        if (!found.ok) return found;
        counts.push(found.value);
      }
      const hasMarkers = (path: string) => {
        const [now = 0, ...before] = counts.map((count) => count.get(path) ?? 0);
        return now > Math.max(0, ...before);
      };
      const all = [...new Set([...paths, ...changed])];
      return {
        ok: true,
        value: {
          ok: true,
          conflicts: paths.map((path) => ({
            path,
            left: unmerged.includes(path) || hasMarkers(path),
          })),
          changed: all.slice(paths.length),
          missing: all.filter((path) => !there.includes(path)),
        },
      };
    },
  };
}

function reasonFrom(answer: string): UnknownConflicts {
  switch (answer) {
    case 'no_merge':
    case 'rewritten':
    case 'old_git':
      return answer;
    default:
      throw new Error(`An answer that the script does not give: ${answer}`);
  }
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
