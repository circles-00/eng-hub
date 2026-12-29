import { createHash } from 'node:crypto';
import type { AgentChanges, AgentLoss } from '@eng/contracts';
import { type FileDiff, type Hunk, parseDiff } from '@eng/diff';
import { noSuchMachine } from '../machines/problems';
import type { Clock } from '../ports/clock';
import type { Machines } from '../ports/machines';
import type { StoredAgent, StoredMachine } from '../ports/records';
import type { WorktreeLoss } from '../ports/working-copies';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { findChange } from '../reviews/change-state';
import { type Agents, refusedByGit } from './agents';
import { findAgent } from './describe-agent';
import { sortConflicts, type WorkFile } from './sort-conflicts';

const patchesPerAnswer = 256 * 1024;
const largestPatch = 1_000_000;
const mostLines = 2_000;
/** States of files that are kept, so that a page can read the rest of what it shows. */
const mostKept = 8;

const generatedNames =
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|composer\.lock|Gemfile\.lock|go\.sum)$/;

interface Services {
  machines: Machines;
  clock: Clock;
  agents: Agents;
}

/** What agents did to files: showing it, and throwing it away. */
export function createAgentWork({ machines, clock, agents }: Services) {
  const kept = new Map<string, WorkFile[]>();

  async function findWork(workspace: WorkspaceContext, id: string) {
    const described = agents.read(workspace, id);
    if (!described.ok) return described;
    const { machineId, outside, folder } = described.value;
    const machine = workspace.machines.find(machineId);
    if (!machine) return noSuchMachine();
    if (!outside) {
      const work = workspace.agents.find(id)?.work;
      return work ? done({ machine, work }) : refused('conflict', 'This agent has no files yet.');
    }
    // Nobody knows where it started from, so what is not committed is what it changed.
    const head = await machines.workingCopies.head(machine, folder ?? '');
    if (!head.ok) return refusedByGit(head.problem, machine);
    const work: NonNullable<StoredAgent['work']> = { folder: folder ?? '', base: head.value };
    return done({ machine, work });
  }

  /** The branch that an agent merges, as long as its change is known. */
  function targetOf(workspace: WorkspaceContext, id: string): string | null {
    const source = workspace.agents.find(id)?.source;
    if (source?.kind !== 'conflicts') return null;
    const change = findChange(workspace, source.changeId);
    return change.ok ? change.value.listed.targetBranch : null;
  }

  /** The files at a version that a page has. */
  function findKept(id: string, version: string): Result<WorkFile[]> {
    const files = kept.get(`${id}:${version}`);
    return files
      ? done(files)
      : refused('conflict', 'The files changed since. Reload the changes to see them.');
  }

  async function findLoss(agent: StoredAgent, machine: StoredMachine) {
    const { worktree, work, checkout } = agent;
    if (!worktree || !work) return done(undefined);
    const { folder } = work;
    const { branch, keepsBranch = false } = worktree;
    const made = { checkout, folder, branch, keepsBranch };
    const loss = await machines.workingCopies.loss(machine, made);
    if (!loss.ok) return refusedByGit(loss.problem, machine);
    return done({ ...loss.value, ...made });
  }

  return {
    async changes(workspace: WorkspaceContext, id: string): Promise<Result<AgentChanges>> {
      const found = await findWork(workspace, id);
      if (!found.ok) return found;
      const { machine, work } = found.value;
      if (work.base === '') {
        const head = await machines.workingCopies.head(machine, work.folder);
        if (!head.ok) {
          return done({
            version: 'no-git',
            files: [],
            complete: true,
            conflicts: null,
            commits: [],
            uncommitted: false,
            readAt: clock.now().toISOString(),
          });
        }
        work.base = head.value;
      }
      const state = await machines.workingCopies.state(machine, work.folder, work.base);
      if (!state.ok) return refusedByGit(state.problem, machine);
      const { version, base, commits, uncommitted } = state.value;
      const diff = await machines.workingCopies.diff(machine, work.folder, base, version);
      if (!diff.ok) return refusedByGit(diff.problem, machine);
      const { targetCommit } = work;
      const all = parseDiff(diff.value).map(toFile);
      const { files, conflicts } = targetCommit
        ? sortConflicts(
            all,
            await machines.branches.readConflicts(machine, {
              ...{ folder: work.folder, base: work.base, version, targetCommit },
              target: targetOf(workspace, id),
            }),
            machine.device,
          )
        : { files: all, conflicts: null };
      const key = `${id}:${version}`;
      kept.delete(key);
      kept.set(key, files);
      for (const old of [...kept.keys()].slice(0, -mostKept)) kept.delete(old);
      return done({
        version,
        files: files.map(({ patch: _, ...file }) => ({ ...file, viewed: false, sinceLook: null })),
        complete: true,
        conflicts,
        commits,
        uncommitted,
        readAt: clock.now().toISOString(),
      });
    },

    patches(
      workspace: WorkspaceContext,
      id: string,
      { version, from }: { version: string; from: number },
    ) {
      const agent = agents.read(workspace, id);
      if (!agent.ok) return agent;
      const files = findKept(id, version);
      if (!files.ok) return files;
      const patches: { path: string; patch: string | null; newLines: number[] }[] = [];
      let size = 0;
      for (const { path, patch } of files.value.slice(from)) {
        if (size >= patchesPerAnswer) break;
        patches.push({ path, patch, newLines: [] });
        size += patch?.length ?? 0;
      }
      const next = from + patches.length;
      return done({ patches, next: next < files.value.length ? next : null });
    },

    async lines(
      workspace: WorkspaceContext,
      id: string,
      { version, path, start, end }: { version: string; path: string; start: number; end: number },
    ): Promise<Result<{ lines: string[]; total: number }>> {
      const found = await findWork(workspace, id);
      if (!found.ok) return found;
      const files = findKept(id, version);
      if (!files.ok) return files;
      if (!files.value.some((file) => file.path === path && file.status !== 'removed')) {
        return refused('not_found', 'This file is not part of the changes.');
      }
      if (start < 1 || end < start || end - start >= mostLines) {
        return refused('invalid', `Ask for 1 to ${mostLines} lines.`);
      }
      const { machine, work } = found.value;
      const text = await machines.workingCopies.readFile(machine, work.folder, version, path);
      if (!text.ok) return refusedByGit(text.problem, machine);
      const lines = text.value.split('\n');
      if (lines.at(-1) === '') lines.pop();
      return done({ lines: lines.slice(start - 1, end), total: lines.length });
    },

    async loss(workspace: WorkspaceContext, id: string): Promise<Result<AgentLoss>> {
      const agent = findAgent(workspace, id);
      if (!agent.ok) return agent;
      const machine = workspace.machines.find(agent.value.machineId);
      if (!machine) return noSuchMachine();
      const loss = await findLoss(agent.value, machine);
      if (!loss.ok) return loss;
      return done({
        id: lossId(loss.value),
        running: agent.value.phase !== 'stopped',
        worktree: loss.value
          ? {
              folder: loss.value.folder,
              branch: loss.value.branch,
              keepsBranch: loss.value.keepsBranch,
              uncommitted: loss.value.uncommitted,
              ignored: loss.value.ignored,
              commits: loss.value.commits,
              complete: loss.value.complete,
            }
          : null,
      });
    },

    /**
     * Stops an agent and removes what the hub made for it. `agreed` is the ID of the loss that the
     * user saw. Null forgets an agent on a machine that can't be reached, and changes nothing there.
     */
    async remove(
      workspace: WorkspaceContext,
      id: string,
      agreed: string | null,
    ): Promise<Result<{ done: true }>> {
      const agent = findAgent(workspace, id);
      if (!agent.ok) return agent;
      const machine = workspace.machines.find(agent.value.machineId);
      const before = machine ? await findLoss(agent.value, machine) : noSuchMachine();
      if (agreed === null) {
        if (before.ok) {
          return refused('conflict', `${agent.value.device} answers again. Look at it once more.`);
        }
        agents.forget(workspace, agent.value, 'agent_forgotten');
        return done({ done: true });
      }
      if (!before.ok) return before;
      if (!machine) return noSuchMachine();
      const changed = () =>
        refused(
          'conflict',
          'Its files changed since you looked. Nothing was removed. Look at them again.',
        );
      if (lossId(before.value) !== agreed) return changed();
      const place = agent.value.worktree?.place;
      if (before.value && place) {
        // One that fixes conflicts works where the branch is, and that can be here.
        const others = await agents.foldersInUse(workspace, machine, id);
        const other = others.find(({ folder }) => `${folder}/`.includes(`/${place}/`));
        if (other) {
          return refused(
            'conflict',
            `${other.title ? `“${other.title}”` : 'Another agent'} is open in this folder too. Stop it first. Nothing was removed.`,
          );
        }
      }

      const stopped = await agents.stop(workspace, id);
      if (!stopped.ok) return stopped;
      // It may have written something until the moment it stopped.
      const latest = findAgent(workspace, id);
      if (!latest.ok) return latest;
      const after = await findLoss(latest.value, machine);
      if (!after.ok) return after;
      if (lossId(after.value) !== agreed) return changed();
      if (after.value) {
        const removed = await machines.workingCopies.remove(
          machine,
          after.value,
          after.value.branchCommit,
        );
        if (!removed.ok) return refusedByGit(removed.problem, machine);
      }
      const cleared = await agents.removeAttachments(workspace, id);
      if (!cleared.ok) return cleared;
      agents.forget(workspace, latest.value, 'agent_removed');
      return done({ done: true });
    },
  };
}

export type AgentWork = ReturnType<typeof createAgentWork>;

const lossId = (loss: WorktreeLoss | undefined) =>
  createHash('sha256')
    .update(JSON.stringify(loss ?? null))
    .digest('hex');

function toFile({ hunks, binary, oldMode, newMode, ...file }: FileDiff): WorkFile {
  const count = (kind: 'added' | 'removed') =>
    hunks.reduce((sum, { lines }) => sum + lines.filter((line) => line.kind === kind).length, 0);
  const patch = hunks.map(writeHunk).join('\n');
  const omitted = binary ? 'binary' : patch.length > largestPatch ? 'too_large' : null;
  return {
    ...file,
    additions: count('added'),
    deletions: count('removed'),
    oldMode: oldMode ?? null,
    newMode: newMode ?? null,
    generated: generatedNames.test(file.path),
    patch: omitted ? null : patch,
    omitted,
  };
}

const signs = { same: ' ', added: '+', removed: '-' };

function writeHunk({ oldStart, oldCount, newStart, newCount, heading, lines }: Hunk): string {
  return [
    `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@ ${heading}`,
    ...lines.flatMap(({ kind, text, endsWithoutNewline }) => {
      const line = signs[kind] + text;
      return endsWithoutNewline ? [line, '\\ No newline at end of file'] : line;
    }),
  ].join('\n');
}
