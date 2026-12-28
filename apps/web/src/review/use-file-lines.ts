import {
  type OpenChange,
  type RouteResponse,
  readLinesRoute,
  readPatchesRoute,
} from '@eng/contracts';
import { type DiffLine, type Hunk, parseHunks } from '@eng/diff';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { callHub, HubError } from '../hub/call-hub';
import { slowMs } from '../hub/queries';
import { contextLines } from './rows';

const step = 20;

/** Code that follows on from line to line, for highlighting. */
type Block = readonly DiffLine[];

interface FilePatch {
  hunks: Hunk[];
  blocks: Block[];
  newLines: ReadonlySet<number>;
}

interface Context {
  blocks: Block[];
  lines: ReadonlyMap<number, DiffLine>;
  total: number | undefined;
}

const nothing: Context = { blocks: [], lines: new Map(), total: undefined };

/** Where lines come from. Those of one commit never change. */
interface LinesOrigin {
  key: readonly unknown[];
  commit: string;
  readPatches: (
    from: number,
    signal: AbortSignal,
  ) => Promise<RouteResponse<typeof readPatchesRoute>>;
  readLines: (
    path: string,
    start: number,
    end: number,
  ) => Promise<RouteResponse<typeof readLinesRoute>>;
}

export function useFileLines(workspaceId: string, open: OpenChange) {
  const params = { workspaceId, changeId: open.change.id };
  const commit = open.headCommit;
  return useLinesFrom({
    key: [readPatchesRoute.path, params, commit, open.newCommits?.lookedCommit],
    commit,
    readPatches: (from, signal) =>
      callHub(readPatchesRoute, { params, query: { commit, from } }, signal, slowMs),
    readLines: (path, start, end) =>
      callHub(readLinesRoute, { params, query: { commit, path, start, end } }, undefined, slowMs),
  });
}

/** The lines of every file. The first files can be read while the others still load. */
export function useLinesFrom({ key, commit, readPatches, readLines }: LinesOrigin) {
  const {
    data,
    error,
    hasNextPage,
    isFetching,
    fetchNextPage: readMore,
  } = useInfiniteQuery({
    queryKey: key,
    queryFn: async ({ pageParam, signal }) => {
      const { patches, next } = await readPatches(pageParam, signal);
      const files = patches.map(({ path, patch, newLines }): [string, FilePatch] => {
        const hunks = parseHunks(patch ?? '');
        const blocks = hunks.flatMap(({ lines }) => [
          lines.filter(({ kind }) => kind !== 'added'),
          lines.filter(({ kind }) => kind !== 'removed'),
        ]);
        return [path, { hunks, blocks, newLines: new Set(newLines) }];
      });
      return { files, next };
    },
    initialPageParam: 0,
    getNextPageParam: ({ next }) => next,
    // A commit's patches never change.
    staleTime: 'static',
  });
  useEffect(() => {
    if (hasNextPage && !isFetching && !error) void readMore();
  }, [hasNextPage, isFetching, error, readMore]);

  const patches = useMemo(
    () => new Map(data?.pages.flatMap(({ files }) => files) ?? []),
    [data?.pages],
  );

  const [contexts, setContexts] = useState<{ commit: string; files: Map<string, Context> }>();
  const files = contexts?.commit === commit ? contexts.files : undefined;
  const [contextProblem, setContextProblem] = useState<string>();

  /** Loads unchanged lines. Without an end, it tries a few more after `start`. */
  async function showContext(path: string, start: number, end = start + step - 1) {
    setContextProblem(undefined);
    try {
      const { lines, total } = await readLines(path, start, end);
      const loaded = contextLines(patches.get(path)?.hunks ?? [], start, lines);
      setContexts((current) => {
        const before = current?.commit === commit ? current.files : new Map<string, Context>();
        const known = before.get(path) ?? nothing;
        const added = loaded.map((line): [number, DiffLine] => [line.new, line]);
        const context = {
          blocks: [...known.blocks, loaded],
          lines: new Map([...known.lines, ...added]),
          total,
        };
        return { commit, files: new Map(before).set(path, context) };
      });
    } catch (problem) {
      if (!(problem instanceof HubError)) throw problem;
      setContextProblem(problem.message);
    }
  }

  const patchOf = (path: string) => patches.get(path);
  const contextOf = (path: string) => files?.get(path) ?? nothing;
  return {
    patchOf,
    contextOf,
    blocksOf: (path: string) => [...(patchOf(path)?.blocks ?? []), ...contextOf(path).blocks],
    showContext,
    problem: error?.message ?? contextProblem,
    retry: () => (error ? void readMore() : setContextProblem(undefined)),
  };
}

export type FileLinesSource = ReturnType<typeof useFileLines>;
