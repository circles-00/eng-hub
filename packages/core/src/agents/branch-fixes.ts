import type { Agent, BranchPlace, CommentFix, ConflictFix, ConversationItem } from '@eng/contracts';
import { defaultRule } from '../library/default-rules';
import type { Library } from '../library/items';
import { noSuchMachine } from '../machines/problems';
import type { ConversationSighting } from '../ports/agent-runtime';
import type { Machines } from '../ports/machines';
import type { StoredAgent } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { findChange, findProjectForChange } from '../reviews/change-state';
import { type Agents, noCheckout, refusedByGit, type WantedAgent } from './agents';
import {
  agentOnBranch,
  type BranchSource,
  findBranchChange,
  lastCommentAgent,
  lastConflictAgent,
  refusedByBranch,
  refuseSecond,
  wantedBranch,
} from './change-branch';
import { summaryHeading } from './propose-conflict-fix';

const readingMs = 20_000;

interface Services {
  machines: Machines;
  shared: Library;
  agents: Agents;
}

type Place = BranchPlace & { projectId: string };

/** Agents that work on a change in its own branch, and what came of it. */
export function createBranchFixes({ machines, shared, agents }: Services) {
  async function findPlace(
    workspace: WorkspaceContext,
    source: Pick<BranchSource, 'kind' | 'changeId'>,
    machineId: string,
  ): Promise<Result<Place>> {
    const change = findBranchChange(workspace, source);
    if (!change.ok) return change;
    const { listed } = change.value;
    const project = findProjectForChange(workspace, change.value);
    if (!project) {
      return refused('conflict', `Add ${listed.repository} as a project first, under Projects.`);
    }
    const machine = workspace.machines.find(machineId);
    if (!machine) return noSuchMachine();
    const place = { projectId: project.id, branch: listed.sourceBranch, behind: 0, ahead: 0 };
    const isForComments = source.kind === 'comments';
    const busy = isForComments ? agentOnBranch(workspace, source.changeId) : undefined;
    if (busy) {
      const { id, title, work } = busy;
      return done({ ...place, folder: work?.folder ?? null, agent: { id, title } });
    }
    const checkout = project.checkouts[machineId];
    if (!checkout) return noCheckout(project, machine);
    const inUse = await agents.foldersInUse(workspace, machine);
    const wanted = wantedBranch(source, listed, checkout, inUse);
    const found = await machines.branches.find(machine, wanted);
    if (!found.ok) return refusedByGit(found.problem, machine);
    if (!found.value.ok) {
      const { problem } = found.value;
      const user = problem.kind === 'in_use' ? inUse[problem.user] : undefined;
      if (isForComments && user?.agentId && problem.kind === 'in_use') {
        const agent = { id: user.agentId, title: user.title ?? 'An agent' };
        return done({ ...place, folder: problem.folder, agent });
      }
      return refusedByBranch(problem, wanted, machine, inUse);
    }
    const { folder, behind, ahead } = found.value;
    return done({ ...place, folder, behind, ahead, agent: null });
  }

  async function readWork(
    workspace: WorkspaceContext,
    { work, machineId }: StoredAgent,
    branch: string,
  ): Promise<Result<CommentFix['work']>> {
    if (!work) return done(null);
    const machine = workspace.machines.find(machineId);
    if (!machine) return noSuchMachine();
    const { folder, base } = work;
    const [read, head] = await Promise.all([
      // Nothing is merged, and the rest of what it tells is the same.
      machines.branches.readMerge(machine, { folder, base, targetCommit: base, branch }),
      machines.workingCopies.head(machine, folder),
    ]);
    if (!read.ok) return refusedByGit(read.problem, machine);
    if (!head.ok) return refusedByGit(head.problem, machine);
    const { isPushed, uncommitted, hasUpstream } = read.value;
    const isElsewhere = read.value.branch !== branch;
    const hasCommits = head.value !== base;
    return done({
      hasCommits,
      isPushed,
      pushCommand:
        !hasCommits || isPushed || isElsewhere ? null : pushCommand(folder, branch, hasUpstream),
      isElsewhere,
      uncommitted,
    });
  }

  async function readMerge(
    workspace: WorkspaceContext,
    { work, machineId }: StoredAgent,
    branch: string,
  ): Promise<Result<ConflictFix['merge']>> {
    if (!work?.targetCommit) return done(null);
    const machine = workspace.machines.find(machineId);
    if (!machine) return noSuchMachine();
    const { folder, base, targetCommit } = work;
    const read = await machines.branches.readMerge(machine, { folder, base, targetCommit, branch });
    if (!read.ok) return refusedByGit(read.problem, machine);
    const { value: state } = read;
    const isElsewhere = state.branch !== branch;
    const isCommitted = state.isMerged && !state.isUnfinished && !isElsewhere;
    return done({
      isCommitted,
      isUnderWay: state.isUnfinished,
      pushCommand:
        isCommitted && !state.isPushed ? pushCommand(folder, branch, state.hasUpstream) : null,
      isPushed: state.isPushed,
      isRewritten: !state.keepsCommits,
      isElsewhere,
      unmerged: state.unmerged,
      withMarkers: state.withMarkers,
      uncommitted: state.uncommitted,
    });
  }

  /** Its conversation as it is now. Undefined when there is none, or none that can be read. */
  async function readConversation(
    workspace: WorkspaceContext,
    id: string,
  ): Promise<readonly ConversationItem[] | undefined> {
    const { promise, resolve } = Promise.withResolvers<ConversationSighting | undefined>();
    const stop = agents.follow(workspace, id, resolve);
    const timer = setTimeout(resolve, readingMs);
    const sighting = await promise;
    clearTimeout(timer);
    stop();
    return sighting?.ok ? sighting.items : undefined;
  }

  return {
    findPlace,

    /** Looks at the branch before there is an agent, so that a refusal leaves nothing behind. */
    async start(
      workspace: WorkspaceContext,
      source: BranchSource,
      wanted: WantedAgent,
    ): Promise<Result<Agent>> {
      const second = refuseSecond(workspace, source);
      if (!second.ok) return second;
      const place = await findPlace(workspace, source, wanted.machineId);
      if (!place.ok) return place;
      const { projectId, agent } = place.value;
      if (agent) {
        return refused('conflict', `“${agent.title}” is on the branch of this change already.`);
      }
      if (source.kind === 'comments') return agents.start(workspace, { ...wanted, projectId });
      // Those of the project or its workspace reach every tool with the other rules.
      const rules = defaultRule(workspace, shared, projectId, 'conflicts');
      const prompt = rules ? `${wanted.prompt}\n\n${rules}` : wanted.prompt;
      return agents.start(workspace, { ...wanted, projectId, prompt });
    },

    async readComments(
      workspace: WorkspaceContext,
      changeId: string,
    ): Promise<Result<CommentFix | null>> {
      const change = findChange(workspace, changeId);
      if (!change.ok) return change;
      const agent = lastCommentAgent(workspace, changeId);
      if (!agent) return done(null);
      const branch = change.value.listed.sourceBranch;
      const work = await readWork(workspace, agent, branch);
      return done({
        agentId: agent.id,
        branch,
        work: work.ok ? work.value : null,
        problem: work.ok ? null : work.problem.message,
      });
    },

    async read(workspace: WorkspaceContext, changeId: string): Promise<Result<ConflictFix | null>> {
      const change = findChange(workspace, changeId);
      if (!change.ok) return change;
      const agent = lastConflictAgent(workspace, changeId);
      if (!agent) return done(null);
      const branch = change.value.listed.sourceBranch;
      const [merge, items] = await Promise.all([
        readMerge(workspace, agent, branch),
        readConversation(workspace, agent.id),
      ]);
      return done({
        agentId: agent.id,
        branch,
        merge: merge.ok ? merge.value : null,
        summary: items ? findSummary(items) : null,
        problem: !merge.ok
          ? merge.problem.message
          : items
            ? null
            : `The conversation of the agent on ${agent.device} can’t be read now.`,
      });
    },
  };
}

const pushCommand = (folder: string, branch: string, hasUpstream: boolean) =>
  `git -C ${forShell(folder)} push ${hasUpstream ? '' : '-u '}origin ${forShell(branch)}`;

/** The branch needs none of this, as others are refused. */
const forShell = (text: string) =>
  /^[\w./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;

export type BranchFixes = ReturnType<typeof createBranchFixes>;

/** The last one it wrote. It may have said more since, when it was asked something. */
function findSummary(items: readonly ConversationItem[]): string | null {
  const heading = new RegExp(`^[#*\\s]*${summaryHeading}[*:\\s]*$`, 'im');
  for (const item of items.toReversed()) {
    const found = item.kind === 'answer' ? heading.exec(item.text) : null;
    if (found) return found.input.slice(found.index + found[0].length).trim() || null;
  }
  return null;
}
