import { type ClaimedFix, isClosed, type Remark } from '@eng/contracts';
import { isOnBranch } from '../agents/change-branch';
import { readRemote } from '../machines/checkouts';
import type { McpAccess } from '../mcp/connections';
import { plainText } from '../plain-text';
import type { Clock } from '../ports/clock';
import type { StoredChange, StoredRemark } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { findChange } from './change-state';
import { findUnsent, toRemark } from './remarks';

type Asker = Pick<McpAccess, 'agentId' | 'name'>;

export interface WantedChange {
  changeId?: string | undefined;
  /** The address of a Git remote, or a name such as `acme/web`. */
  repository?: string | undefined;
  branch?: string | undefined;
}

/** What is still to be fixed in the change that a branch belongs to. It never guesses which. */
export function readFindingsToFix(
  workspace: WorkspaceContext,
  asker: Asker,
  wanted: WantedChange,
): Result<{ change: StoredChange; findings: Remark[] }> {
  const change = findChangeOf(workspace, asker, wanted);
  if (!change.ok) return change;
  const open = workspace.remarks.listFor(change.value.id).filter(isToFix).map(toRemark);
  const isClaimed = ({ fix }: Remark) => fix?.state === 'to_check';
  return done({
    change: change.value,
    findings: [...open.filter((each) => !isClaimed(each)), ...open.filter(isClaimed)],
  });
}

const isToFix = (remark: StoredRemark) =>
  remark.author === 'ai' && !isClosed(remark) && !remark.posted;

/** Says that a finding is fixed. Whether it is remains for the user to decide. */
export function claimFixed(
  workspace: WorkspaceContext,
  clock: Clock,
  asker: Asker,
  { findingId, note }: { findingId: string; note: string },
): Result<{ changeId: string; fix: ClaimedFix }> {
  const remark = workspace.remarks.find(findingId);
  if (remark?.author !== 'ai') return refused('not_found', 'There is no such finding.');
  const own = changeOfAgent(workspace, asker);
  if (own?.ok && own.value.id !== remark.changeId) {
    return refused('invalid', 'This finding is about another change than the one you work on.');
  }
  if (isClosed(remark)) {
    return refused('conflict', 'The user already closed this finding.');
  }
  const unsent = findUnsent(workspace, remark.changeId, findingId);
  if (!unsent.ok) return unsent;
  const words = plainText(note);
  if (words === '') return refused('invalid', 'Say in the note what you changed.');
  const at = clock.now().toISOString();
  const fix = { state: 'to_check', by: asker.name, at, note: words } as const;
  workspace.remarks.save({ ...remark, fix });
  return done({ changeId: remark.changeId, fix });
}

function findChangeOf(
  workspace: WorkspaceContext,
  asker: Asker,
  { changeId, repository, branch }: WantedChange,
): Result<StoredChange> {
  if (changeId !== undefined) return findChange(workspace, changeId);
  if (repository !== undefined && branch !== undefined) {
    return onBranch(workspace, repository, branch);
  }
  if (repository === undefined && branch === undefined) {
    const own = changeOfAgent(workspace, asker);
    if (own) return own;
  }
  return refused(
    'invalid',
    'Name both the repository and the branch: what "git remote get-url origin" and "git branch --show-current" print. Or give the changeId from list_changes.',
  );
}

/** The one that an agent was started for, or whose branch its worktree is on. */
function changeOfAgent(
  workspace: WorkspaceContext,
  { agentId }: Asker,
): Result<StoredChange> | undefined {
  const agent = agentId === null ? undefined : workspace.agents.find(agentId);
  if (!agent) return undefined;
  const { source, worktree, repository } = agent;
  if (source.kind === 'findings' || isOnBranch(source)) {
    return findChange(workspace, source.changeId);
  }
  return worktree && repository ? onBranch(workspace, repository, worktree.branch) : undefined;
}

function onBranch(
  workspace: WorkspaceContext,
  address: string,
  branch: string,
): Result<StoredChange> {
  const remote = readRemote(address);
  const repository = remote?.repository ?? address.trim().replace(/\.git$/, '');
  const found = workspace.changes.list().filter(({ id, listed }) => {
    const isSame = listed.repository.toLowerCase() === repository.toLowerCase();
    const isThere = !remote || new URL(listed.url).hostname === remote.host;
    // A fork can have a branch of the same name, which is not the one that is meant.
    const isBranch = listed.sourceBranch === branch && !listed.fromFork;
    const isClosed = workspace.details.find(id)?.detail.open === false;
    return isSame && isThere && isBranch && !isClosed;
  });
  const [first, ...others] = found;
  if (first && others.length === 0) return done(first);
  if (first) {
    const numbers = found.map(({ id, listed }) => `#${listed.number} (changeId ${id})`).join(', ');
    return refused(
      'conflict',
      `More than one change comes from this branch: ${numbers}. Ask for one by its changeId.`,
    );
  }
  return refused(
    'not_found',
    'The hub knows no open change from this branch. Look for it with list_changes and give its changeId. One from a fork is only found that way, and one whose address has another host in it.',
  );
}
