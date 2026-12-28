import type { BranchProblem, WantedBranch } from '../ports/branches';
import type { StoredAgent, StoredChange, StoredMachine } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { findChange } from '../reviews/change-state';

/** A folder where somebody is at work. The title is null when it is none of this workspace. */
export interface FolderInUse {
  folder: string;
  title: string | null;
}

/**
 * These mean nothing to a shell, as agents write branch names in commands. Claude reads the file
 * that a word with `@` in front names.
 */
const plainName = /^(?!@)[\p{L}\p{N}._/@%+=,#-]+$/u;

/** A change whose conflicts an agent can solve. */
export function findConflict(workspace: WorkspaceContext, changeId: string): Result<StoredChange> {
  const change = findChange(workspace, changeId);
  if (!change.ok) return change;
  const { listed } = change.value;
  if (workspace.details.find(changeId)?.detail.open === false) {
    return refused('conflict', 'This change is no longer open.');
  }
  if (!listed.conflicts) return refused('conflict', 'This change has no conflicts any more.');
  if (listed.fromFork) {
    return refused(
      'conflict',
      `The branch ${listed.sourceBranch} is in a fork, and the hub only works in ${listed.repository} itself. Solve these conflicts in a checkout of the fork.`,
    );
  }
  const odd = [listed.sourceBranch, listed.targetBranch].find((name) => !plainName.test(name));
  if (odd !== undefined) {
    return refused(
      'conflict',
      `The name of the branch ${odd} has characters that a shell could run as a command or that make an agent read a file, so no agent is started on it.`,
    );
  }
  return change;
}

const isForConflicts = ({ source }: StoredAgent, changeId: string) =>
  source.kind === 'conflicts' && source.changeId === changeId;

export const lastConflictAgent = ({ agents }: WorkspaceContext, changeId: string) =>
  agents.list().findLast((agent) => isForConflicts(agent, changeId));

/** There is one at a time for a change. One that waits counts too, because it can go on. */
export function refuseSecond({ agents }: WorkspaceContext, changeId: string): Result<void> {
  const other = agents
    .list()
    .find((agent) => isForConflicts(agent, changeId) && agent.phase !== 'stopped');
  return other
    ? refused('conflict', `“${other.title}” is on these conflicts already.`)
    : done(undefined);
}

export function wantedBranch(
  { sourceBranch, targetBranch, headCommit }: StoredChange['listed'],
  checkout: string,
  inUse: readonly FolderInUse[],
): WantedBranch {
  return {
    checkout,
    branch: sourceBranch,
    target: targetBranch,
    headCommit,
    inUse: inUse.map(({ folder }) => folder),
  };
}

const named = (files: string[], count: number) =>
  files.join(', ') + (count > files.length ? ` and ${count - files.length} more` : '');

const counted = (count: number, one: string, more: string) =>
  `${count} ${count === 1 ? one : more}`;

/** Why no agent can work on the branch now, and what to do about it. */
export function refusedByBranch(
  problem: BranchProblem,
  { branch, target, checkout }: Pick<WantedBranch, 'branch' | 'target' | 'checkout'>,
  { device }: StoredMachine,
  inUse: readonly FolderInUse[],
) {
  return refused('conflict', words());

  function words(): string {
    switch (problem.kind) {
      case 'bad_name':
        return `Git on ${device} takes no branch called “${problem.branch}”.`;
      case 'not_on_remote':
        return `Where ${checkout} on ${device} was cloned from, there is no branch ${problem.branch}.`;
      case 'other_branch':
        return `Where ${checkout} on ${device} was cloned from, the branch ${branch} does not have the newest commit of this change. It was changed a moment ago, or the change comes from another repository. Refresh the change and try again.`;
      case 'nothing_to_merge':
        return `The branch ${branch} already has everything from ${target}, so nothing is left to solve. The label goes away once the change is read again.`;
      case 'in_use': {
        const { folder, user } = problem;
        const title = inUse[user]?.title;
        return `${title ? `“${title}”` : 'Another agent'} is open in ${folder} on ${device}, which has the branch ${branch}. Stop it first, so that the two don’t get in each other’s way.`;
      }
      case 'unfinished':
        return `A merge or rebase of ${branch} is under way in ${problem.folder} on ${device}. Finish or cancel it there first.`;
      case 'uncommitted': {
        const { folder, count, files } = problem;
        return `${folder} on ${device} has the branch ${branch}, with uncommitted changes in ${counted(count, 'file', 'files')}: ${named(files, count)}. Commit or undo them first.`;
      }
      case 'folder_gone':
        return `Git on ${device} says that the branch ${branch} is in ${problem.folder}, and that folder is gone or no worktree any more. Run “git worktree repair” in ${checkout}, or “git worktree prune” if you don’t need that folder.`;
      case 'would_replace': {
        const { folder, count, files } = problem;
        return `${folder} on ${device} has ${counted(count, 'file', 'files')} that Git ignores and the merge would replace: ${named(files, count)}. Move ${count === 1 ? 'it' : 'them'} elsewhere first.`;
      }
      case 'elsewhere':
        return `${problem.folder} on ${device} is not on the branch ${branch} any more. Check it out there first.`;
      case 'not_pushed': {
        const { folder, ahead, behind } = problem;
        const where = `The branch ${branch} in ${folder ?? checkout} on ${device}`;
        const mine = counted(ahead, 'commit that is', 'commits that are');
        return behind === 0
          ? `${where} has ${mine} not pushed. Push them first.`
          : `${where} has ${mine} not pushed, and the remote has ${behind} that ${behind === 1 ? 'is' : 'are'} not there. Bring the two together first.`;
      }
    }
  }
}
