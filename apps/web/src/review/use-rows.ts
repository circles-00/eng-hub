import type { ChangedFile } from '@eng/contracts';
import { useMemo, useRef } from 'react';
import type { Notes } from './collect-notes';
import { type Note, type Row, rowsOf } from './rows';
import type { FileLinesSource } from './use-file-lines';

interface Options {
  files: readonly ChangedFile[];
  lines: FileLinesSource;
  notes: Notes;
  split: boolean;
  isCollapsed: (file: ChangedFile) => boolean;
}

/** The rows of these files. Only the files that changed are worked out again. */
export function useRows({ files, lines, notes, split, isCollapsed }: Options): Row[] {
  const cache = useRef(new Map<string, { from: unknown[]; rows: Row[] }>());
  const perFile = files.map((file) => {
    const { path } = file;
    const patch = lines.patchOf(path);
    const context = lines.contextOf(path);
    const collapsed = isCollapsed(file);
    const own = notes.get(path) ?? [];
    const from = [file, patch, context, collapsed, split, ...own.flatMap(contentOf)];
    const known = cache.current.get(path);
    if (known && isSame(known.from, from)) return known.rows;
    const rows = rowsOf(
      {
        file,
        hunks: file.omitted ? [] : patch?.hunks,
        newLines: patch?.newLines ?? new Set(),
        context: context.lines,
        total: context.total,
        collapsed,
      },
      { split, notes: own },
    );
    cache.current.set(path, { from, rows });
    return rows;
  });
  const last = useRef<Row[][]>([]);
  if (!isSame(last.current, perFile)) last.current = perFile;
  const stable = last.current;
  return useMemo(() => stable.flat(), [stable]);
}

const contentOf = (note: Note): unknown[] =>
  note.kind === 'thread' ? [note.thread] : note.kind === 'remark' ? [note.remark] : [note.id];

const isSame = (before: readonly unknown[], after: readonly unknown[]) =>
  before.length === after.length && before.every((each, index) => each === after[index]);
