import { createHash } from 'node:crypto';
import type { CommitLine, GitResult, WorkingCopies } from '@eng/core';
import { createFakeBranches } from './branches';

export interface FakeWork {
  /** What `git diff` says about it since it was made. */
  diff: string;
  /** By path. */
  files: Map<string, string>;
  uncommitted: string[];
  ignored: string[];
  commits: CommitLine[];
  branch: string | null;
}

const base = 'b'.repeat(40);

/** Worktrees in memory, by their full path. A checkout is there as soon as something asks for it. */
export function createFakeWorkingCopies() {
  const works = new Map<string, FakeWork>();
  let problem: string | undefined;

  function workIn(folder: string, branch: string | null = null): FakeWork {
    const known = works.get(folder);
    if (known) return known;
    const work: FakeWork = {
      diff: '',
      files: new Map(),
      uncommitted: [],
      ignored: [],
      commits: [],
      branch,
    };
    works.set(folder, work);
    return work;
  }

  function answer<Value>(read: () => Value): GitResult<Value> {
    return problem
      ? { ok: false, problem: { kind: 'git', message: problem } }
      : { ok: true, value: read() };
  }

  function makeWorktree(place: string, branch: string): string {
    const folder = `/home/sam/.local/share/eng-system/${place}`;
    workIn(folder, branch);
    return folder;
  }

  const versionOf = (folder: string) =>
    createHash('sha1').update(workIn(folder).diff).digest('hex');

  const workingCopies: WorkingCopies = {
    add: async (_, { place, branch, from }) =>
      answer(() => {
        const folder = makeWorktree(place, branch);
        return { folder, commit: from.commit ?? base, stale: false };
      }),
    head: async () => answer(() => base),
    loss: async (_, { folder }) =>
      answer(() => {
        const { uncommitted, ignored, commits } = workIn(folder);
        const isThere = works.has(folder);
        return {
          ...structuredClone({ uncommitted, ignored, commits }),
          complete: true,
          branchCommit: isThere ? base : null,
          headCommit: isThere ? base : null,
        };
      }),
    remove: async (_, { folder }) => answer(() => void works.delete(folder)),
    state: async (_, folder) =>
      answer(() => {
        const { commits, uncommitted } = workIn(folder);
        return {
          version: versionOf(folder),
          base,
          headCommit: base,
          commits,
          uncommitted: uncommitted.length > 0,
        };
      }),
    diff: async (_, folder) => answer(() => workIn(folder).diff),
    readFile: async (_, folder, __, path) => answer(() => workIn(folder).files.get(path) ?? ''),
  };

  return {
    workingCopies,
    ...createFakeBranches(answer, makeWorktree, (folder) => workIn(folder).uncommitted),
    work: workIn,
    has: (folder: string) => works.has(folder),
    /** Makes Git refuse everything, until it is called without a message. */
    refuse(message?: string) {
      problem = message;
    },
  };
}
