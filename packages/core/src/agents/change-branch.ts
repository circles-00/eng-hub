import type { Agent, AgentSource } from '@eng/contracts';
import type { BranchProblem, WantedBranch } from '../ports/branches';
import type { StoredAgent, StoredChange, StoredMachine } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { findChange } from '../reviews/change-state';

/** A folder where somebody is at work. The title is null when it is none of this workspace. */
export interface FolderInUse {
  folder: string;
  title: string | null;
  agentId?: string;
}

/**
 * These mean nothing to a shell, as agents write branch names in commands. Claude reads the file
 * that a word with `@` in front names.
 */
const plainName = /^(?!@)[\p{L}\p{N}._/@%+=,#-]+$/u;

/** What an agent does on the branch of a change itself. */
export type BranchSource = AgentSource & { kind: 'conflicts' | 'comments' };

export const isOnBranch = (source: AgentSource): source is BranchSource =>
  source.kind === 'conflicts' || source.kind === 'comments';

/** A change that an agent can work on in its own branch. */
export function findBranchChange(
  workspace: WorkspaceContext,
  { kind, changeId }: Pick<BranchSource, 'kind' | 'changeId'>,
): Result<StoredChange> {
  const change = findChange(workspace, changeId);
  if (!change.ok) return change;
  const { listed } = change.value;
  const isForConflicts = kind === 'conflicts';
  if (workspace.details.find(changeId)?.detail.open === false) {
    return refused('conflict', 'This change is no longer open.');
  }
  if (isForConflicts && !listed.conflicts) {
    return refused('conflict', 'This change has no conflicts any more.');
  }
  if (!isForConflicts && !listed.mine) {
    return refused('conflict', 'Agents only fix comments on your own changes.');
  }
  if (listed.fromFork) {
    return refused(
      'conflict',
      `The branch ${listed.sourceBranch} is in a fork, and the hub only works in ${listed.repository} itself. ${isForConflicts ? 'Solve these conflicts' : 'Fix these comments'} in a checkout of the fork.`,
    );
  }
  const names = [listed.sourceBranch, ...(isForConflicts ? [listed.targetBranch] : [])];
  const odd = names.find((name) => !plainName.test(name));
  if (odd !== undefined) {
    return refused(
      'conflict',
      `The name of the branch ${odd} has characters that a shell could run as a command or that make an agent read a file, so no agent is started on it.`,
    );
  }
  return change;
}

export const lastConflictAgent = ({ agents }: WorkspaceContext, changeId: string) =>
  agents
    .list()
    .findLast(({ source }) => source.kind === 'conflicts' && source.changeId === changeId);

export const lastCommentAgent = ({ agents }: WorkspaceContext, changeId: string) =>
  agents.list().findLast((agent) => commentsOf(agent)?.changeId === changeId);

/** The comments that an agent was started for or got later. */
export function commentsOf({ source, comments }: StoredAgent): Agent['comments'] {
  if (comments) return comments;
  if (source.kind !== 'comments') return null;
  const { changeId, threadIds } = source;
  return { changeId, threadIds };
}

/** There is one at a time for a branch. One that waits counts too, because it can go on. */
export const agentOnBranch = ({ agents }: WorkspaceContext, changeId: string) =>
  agents
    .list()
    .find(
      ({ source, phase }) =>
        isOnBranch(source) && source.changeId === changeId && phase !== 'stopped',
    );

export function refuseSecond(
  workspace: WorkspaceContext,
  { kind, changeId }: Pick<BranchSource, 'kind' | 'changeId'>,
): Result<void> {
  const other = agentOnBranch(workspace, changeId);
  if (!other) return done(undefined);
  const where =
    kind === 'conflicts' && other.source.kind === kind
      ? 'on these conflicts already'
      : 'on the branch of this change already';
  return refused('conflict', `“${other.title}” is ${where}.`);
}

export function wantedBranch(
  { kind }: Pick<BranchSource, 'kind'>,
  { sourceBranch, targetBranch, headCommit }: StoredChange['listed'],
  checkout: string,
  inUse: readonly FolderInUse[],
): WantedBranch {
  return {
    checkout,
    branch: sourceBranch,
    target: kind === 'conflicts' ? targetBranch : null,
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
