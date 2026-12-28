import type { MachineAccess, MachineExecutor, ReviewEngineResult } from '@eng/core';

const gitTimeoutMs = 60_000;
const cleanupTimeoutMs = 30_000;

export interface WorktreeTarget {
  machine: MachineAccess;
  workspaceId: string;
  reviewId: string;
  checkoutFolder: string;
  headCommit: string;
}

export interface PreparedWorktree {
  home: string;
  worktreeDir: string;
  release: () => Promise<void>;
}

const decoder = new TextDecoder();

/**
 * Manages clean detached git worktrees under
 * `~/.local/share/eng-system/<workspaceId>/review-worktrees/<reviewId>`, ref-counted per worktree
 * path so concurrent follow-ups on the same review never collide and cleanup always runs.
 */
export function createWorktreeManager(executor: MachineExecutor) {
  const active = new Map<
    string,
    { refs: number; ready: Promise<ReviewEngineResult<PreparedWorktree>> }
  >();

  async function acquire(
    target: WorktreeTarget,
    onProgress?: (step: string) => void,
  ): Promise<ReviewEngineResult<PreparedWorktree>> {
    validateTarget(target);
    const key = `${target.machine.id}\0${target.workspaceId}\0${target.reviewId}`;
    const existing = active.get(key);
    if (existing) {
      existing.refs += 1;
      const result = await existing.ready;
      if (!result.ok) {
        existing.refs -= 1;
        if (existing.refs === 0) active.delete(key);
        return result;
      }
      return {
        ok: true,
        value: {
          ...result.value,
          release: () => releaseOne(key, target, result.value.worktreeDir),
        },
      };
    }

    const entry = {
      refs: 1,
      ready: prepare(target, key, onProgress),
    };
    active.set(key, entry);
    const result = await entry.ready;
    if (!result.ok) {
      entry.refs -= 1;
      if (entry.refs === 0) active.delete(key);
      return result;
    }
    return result;
  }

  async function prepare(
    target: WorktreeTarget,
    key: string,
    onProgress?: (step: string) => void,
  ): Promise<ReviewEngineResult<PreparedWorktree>> {
    const { machine, workspaceId, reviewId, checkoutFolder, headCommit } = target;
    const pwd = await executor.run(machine, { program: 'pwd', timeoutMs: 15_000 });
    if (!pwd.ok) return { ok: false, problem: { kind: 'machine', problem: pwd.problem } };
    if (pwd.value.exitCode !== 0) {
      return {
        ok: false,
        problem: { kind: 'failed', message: `Could not read home folder on ${machine.device}.` },
      };
    }
    const home = decoder.decode(pwd.value.output).trim();
    const worktreesRoot = `${home}/.local/share/eng-system/${workspaceId}/review-worktrees`;
    const worktreeDir = `${worktreesRoot}/${reviewId}`;

    const mk = await executor.run(machine, {
      program: 'mkdir',
      args: ['-p', worktreesRoot],
      timeoutMs: 15_000,
    });
    if (!mk.ok) return { ok: false, problem: { kind: 'machine', problem: mk.problem } };
    if (mk.value.exitCode !== 0) {
      return {
        ok: false,
        problem: { kind: 'failed', message: 'Could not prepare the review worktree folder.' },
      };
    }

    const hasCommit = async () =>
      executor.run(machine, {
        program: 'git',
        folder: checkoutFolder,
        args: ['cat-file', '-e', `${headCommit}^{commit}`],
        timeoutMs: 15_000,
      });

    let found = await hasCommit();
    if (!found.ok) return { ok: false, problem: { kind: 'machine', problem: found.problem } };

    if (found.value.exitCode !== 0) {
      onProgress?.(`Fetching commit ${headCommit.slice(0, 7)}`);
      const fetchCommit = await executor.run(machine, {
        program: 'git',
        folder: checkoutFolder,
        args: ['fetch', '--no-tags', 'origin', headCommit],
        timeoutMs: gitTimeoutMs,
      });
      if (!fetchCommit.ok) {
        return { ok: false, problem: { kind: 'machine', problem: fetchCommit.problem } };
      }
      found = await hasCommit();
      if (!found.ok) return { ok: false, problem: { kind: 'machine', problem: found.problem } };
      if (found.value.exitCode !== 0) {
        const fetchAll = await executor.run(machine, {
          program: 'git',
          folder: checkoutFolder,
          args: ['fetch', '--no-tags', 'origin'],
          timeoutMs: gitTimeoutMs,
        });
        if (!fetchAll.ok) {
          return { ok: false, problem: { kind: 'machine', problem: fetchAll.problem } };
        }
        found = await hasCommit();
        if (!found.ok) return { ok: false, problem: { kind: 'machine', problem: found.problem } };
      }
    }

    if (found.value.exitCode !== 0) {
      return {
        ok: false,
        problem: {
          kind: 'failed',
          message: `Commit ${headCommit.slice(0, 7)} was not found in ${checkoutFolder} on ${machine.device}.`,
        },
      };
    }

    // Clear any stale folder left from a previous interrupted run with the same reviewId.
    await removeWorktree(target, worktreeDir);

    onProgress?.(`Checking out ${headCommit.slice(0, 7)} in a clean worktree`);
    const added = await executor.run(machine, {
      program: 'git',
      folder: checkoutFolder,
      args: ['worktree', 'add', '--detach', worktreeDir, headCommit],
      timeoutMs: gitTimeoutMs,
    });
    if (!added.ok) return { ok: false, problem: { kind: 'machine', problem: added.problem } };
    if (added.value.exitCode !== 0) {
      return {
        ok: false,
        problem: {
          kind: 'failed',
          message: `Could not create a clean worktree for ${headCommit.slice(0, 7)}: ${added.value.errors.trim() || 'git worktree add failed'}.`,
        },
      };
    }

    return {
      ok: true,
      value: {
        home,
        worktreeDir,
        release: () => releaseOne(key, target, worktreeDir),
      },
    };
  }

  async function releaseOne(
    key: string,
    target: WorktreeTarget,
    worktreeDir: string,
  ): Promise<void> {
    const entry = active.get(key);
    if (!entry) return;
    entry.refs -= 1;
    if (entry.refs > 0) return;
    active.delete(key);
    await removeWorktree(target, worktreeDir);
  }

  async function removeWorktree(target: WorktreeTarget, worktreeDir: string): Promise<void> {
    await executor
      .run(target.machine, {
        program: 'git',
        folder: target.checkoutFolder,
        args: ['worktree', 'remove', '--force', worktreeDir],
        timeoutMs: cleanupTimeoutMs,
      })
      .catch(() => undefined);
    await executor
      .run(target.machine, {
        program: 'rm',
        args: ['-rf', worktreeDir],
        timeoutMs: cleanupTimeoutMs,
      })
      .catch(() => undefined);
    await executor
      .run(target.machine, {
        program: 'git',
        folder: target.checkoutFolder,
        args: ['worktree', 'prune'],
        timeoutMs: cleanupTimeoutMs,
      })
      .catch(() => undefined);
  }

  return { acquire };
}

function validateTarget({ workspaceId, reviewId, headCommit }: WorktreeTarget): void {
  if (!/^[a-z0-9]+$/.test(workspaceId)) throw new Error(`Invalid workspace ID: ${workspaceId}`);
  if (!/^[a-zA-Z0-9_-]+$/.test(reviewId)) throw new Error(`Invalid review ID: ${reviewId}`);
  if (!/^[0-9a-f]{40,64}$/.test(headCommit)) throw new Error(`Invalid commit SHA: ${headCommit}`);
}
