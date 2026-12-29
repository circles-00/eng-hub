import type { Agent, ConflictFix, ConversationItem } from '@eng/contracts';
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
  findConflict,
  lastConflictAgent,
  refusedByBranch,
  refuseSecond,
  wantedBranch,
} from './conflict-branch';
import { summaryHeading } from './propose-conflict-fix';

const readingMs = 20_000;

interface Services {
  machines: Machines;
  shared: Library;
  agents: Agents;
}

interface Place {
  projectId: string;
  folder: string | null;
  branch: string;
  behind: number;
}

/** Agents that solve the conflicts of a change on its own branch, and what came of it. */
export function createConflictFixes({ machines, shared, agents }: Services) {
  async function findPlace(
    workspace: WorkspaceContext,
    changeId: string,
    machineId: string,
  ): Promise<Result<Place>> {
    const change = findConflict(workspace, changeId);
    if (!change.ok) return change;
    const { listed } = change.value;
    const project = findProjectForChange(workspace, change.value);
    if (!project) {
      return refused('conflict', `Add ${listed.repository} as a project first, under Projects.`);
    }
    const machine = workspace.machines.find(machineId);
    if (!machine) return noSuchMachine();
    const checkout = project.checkouts[machineId];
    if (!checkout) return noCheckout(project, machine);
    const inUse = await agents.foldersInUse(workspace, machine);
    const wanted = wantedBranch(listed, checkout, inUse);
    const found = await machines.branches.find(machine, wanted);
    if (!found.ok) return refusedByGit(found.problem, machine);
    if (!found.value.ok) return refusedByBranch(found.value.problem, wanted, machine, inUse);
    const { folder, behind } = found.value;
    return done({ projectId: project.id, folder, behind, branch: wanted.branch });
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
    const upstream = state.hasUpstream ? '' : '-u ';
    return done({
      isCommitted,
      isUnderWay: state.isUnfinished,
      pushCommand:
        isCommitted && !state.isPushed
          ? `git -C ${forShell(folder)} push ${upstream}origin ${branch}`
          : null,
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
      changeId: string,
      wanted: WantedAgent,
    ): Promise<Result<Agent>> {
      const second = refuseSecond(workspace, changeId);
      if (!second.ok) return second;
      const place = await findPlace(workspace, changeId, wanted.machineId);
      if (!place.ok) return place;
      // Those of the project or its workspace reach every tool with the other rules.
      const rules = defaultRule(workspace, shared, place.value.projectId, 'conflicts');
      const prompt = rules ? `${wanted.prompt}\n\n${rules}` : wanted.prompt;
      return agents.start(workspace, { ...wanted, projectId: place.value.projectId, prompt });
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

/** The branch needs none of this, as others are refused. */
const forShell = (text: string) =>
  /^[\w./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;

export type ConflictFixes = ReturnType<typeof createConflictFixes>;

/** The last one it wrote. It may have said more since, when it was asked something. */
function findSummary(items: readonly ConversationItem[]): string | null {
  const heading = new RegExp(`^[#*\\s]*${summaryHeading}[*:\\s]*$`, 'im');
  for (const item of items.toReversed()) {
    const found = item.kind === 'answer' ? heading.exec(item.text) : null;
    if (found) return found.input.slice(found.index + found[0].length).trim() || null;
  }
  return null;
}
