import { beforeEach, describe, expect, test } from 'bun:test';
import type { Branches, BranchProblem, GitResult, MachineAccess, WantedBranch } from '@eng/core';

/** A repository with a branch that conflicts with its target, and is checked out nowhere. */
export interface BranchesUnderTest {
  branches: Branches;
  machine: MachineAccess;
  wanted: Omit<WantedBranch, 'inUse'>;
  /** For its worktree, inside the hub's own folder. */
  place: string;
  /** Changes a file there that is called `a.txt`, and commits nothing. */
  change(folder: string): Promise<unknown>;
  /** Merges the target there, solves the conflict and commits. */
  merge(folder: string): Promise<unknown>;
  /** Checks another branch out there. */
  leave(folder: string): Promise<unknown>;
}

export function testBranches(create: () => Promise<BranchesUnderTest>) {
  describe('Branches', () => {
    let all: BranchesUnderTest;

    beforeEach(async () => {
      all = await create();
    });

    const find = async (inUse: string[] = []) =>
      value(await all.branches.find(all.machine, { ...all.wanted, inUse }));
    const open = async (inUse: string[] = []) =>
      value(await all.branches.open(all.machine, { ...all.wanted, inUse, place: all.place }));
    async function opened() {
      const result = await open();
      if (!result.ok) throw new Error(result.problem.kind);
      const { targetCommit } = result;
      if (!targetCommit) throw new Error('It has a target');
      return { ...result, targetCommit };
    }

    test('a branch gets a worktree once, and is found there afterwards', async () => {
      expect(await find()).toEqual({ ok: true, folder: null, behind: 0, ahead: 0 });
      const first = await opened();
      expect(first).toMatchObject({ isNew: true, commit: all.wanted.headCommit });
      expect(first.folder).toEndWith(`/${all.place}`);
      expect(await find()).toEqual({ ok: true, folder: first.folder, behind: 0, ahead: 0 });
      expect(await opened()).toMatchObject({ folder: first.folder, commit: first.commit });
    });

    test('work in its folder keeps others away, but not the one that goes on with it', async () => {
      const { folder } = await opened();
      const check = async (inUse: string[] = []) =>
        value(await all.branches.check(all.machine, { ...all.wanted, folder, inUse }));
      const used = { kind: 'in_use', folder, user: 1 } as const;
      expect(await find(['/elsewhere', folder])).toEqual({ ok: false, problem: used });
      expect(await open(['/elsewhere', folder])).toEqual({ ok: false, problem: used });
      expect(await check(['/elsewhere', folder])).toEqual(used);
      expect(await check()).toBeNull();

      await all.change(folder);
      const problem: BranchProblem = { kind: 'uncommitted', folder, count: 1, files: ['a.txt'] };
      expect(await find()).toEqual({ ok: false, problem });
      expect(await open()).toEqual({ ok: false, problem });
      expect(await check()).toBeNull();
    });

    test('without a target nothing is there to merge, and own commits may wait', async () => {
      const { folder } = await opened();
      await all.merge(folder);
      const wanted = { ...all.wanted, target: null, inUse: [] };
      const found = value(await all.branches.find(all.machine, wanted));
      expect(found).toMatchObject({ ok: true, folder, behind: 0 });
      const again = value(await all.branches.open(all.machine, { ...wanted, place: all.place }));
      expect(again).toMatchObject({ ok: true, folder, targetCommit: null });
    });

    test('nobody goes on in a folder that has another branch by now', async () => {
      const { folder } = await opened();
      await all.leave(folder);
      const checked = await all.branches.check(all.machine, { ...all.wanted, folder, inUse: [] });
      expect(value(checked)).toEqual({ kind: 'elsewhere', folder });
    });

    test('a merge is told from one that never began', async () => {
      const { folder, commit: base, targetCommit } = await opened();
      const { branch } = all.wanted;
      const read = async () =>
        value(await all.branches.readMerge(all.machine, { folder, branch, base, targetCommit }));
      const clean = {
        ...{ branch, keepsCommits: true, isUnfinished: false, unmerged: [], withMarkers: [] },
        ...{ uncommitted: 0, hasUpstream: true },
      };
      expect(await read()).toEqual({ ...clean, isMerged: false, isPushed: true });
      await all.merge(folder);
      expect(await read()).toEqual({ ...clean, isMerged: true, isPushed: false });
    });
  });
}

function value<Value>(result: GitResult<Value>): Value {
  if (!result.ok) throw new Error(Bun.inspect(result.problem));
  return result.value;
}
