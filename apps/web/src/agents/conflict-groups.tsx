import type { AgentChanges, ChangedFile } from '@eng/contracts';
import { StatusMark } from '@eng/ui';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Notes } from '../review/collect-notes';
import type { Row } from '../review/rows';
import type { FileLinesSource } from '../review/use-file-lines';
import { useRows } from '../review/use-rows';
import styles from './conflict-groups.module.css';
import { count } from './count';

interface Options {
  changes: AgentChanges;
  lines: FileLinesSource;
  notes: Notes;
  /** What the user opened or closed, by path. */
  collapsed: Readonly<Record<string, boolean>>;
}

/** The rows of what an agent changed. For one that solves conflicts, those files come first. */
export function useChangeRows({ changes, lines, notes, collapsed }: Options) {
  const { files, conflicts } = changes;
  const [isChosenOpen, setOpen] = useState<boolean>();
  const { left, clean } = useMemo(
    () => ({
      left: new Map(conflicts?.files.map((file) => [file.path, file.left])),
      clean: new Set(conflicts?.clean),
    }),
    [conflicts],
  );
  const parts = useMemo(
    () => ({
      conflicts: files.filter(({ path }) => left.has(path)),
      others: files.filter(({ path }) => !left.has(path) && !clean.has(path)),
      clean: files.filter(({ path }) => clean.has(path)),
    }),
    [files, left, clean],
  );
  // A comment must not be out of sight.
  const isOpen = isChosenOpen ?? parts.clean.some(({ path }) => notes.has(path));

  const isCollapsed = ({ path, generated }: ChangedFile) =>
    collapsed[path] ?? (clean.has(path) ? !notes.has(path) : generated && !left.has(path));
  const shared = { lines, notes, split: false, isCollapsed };
  const conflictRows = useRows({ files: parts.conflicts, ...shared });
  const otherRows = useRows({ files: parts.others, ...shared });
  const cleanRows = useRows({ files: isOpen ? parts.clean : none, ...shared });

  const isGrouped = conflicts !== null && conflicts.problem === null && files.length > 0;
  const rows = useMemo(
    (): Row[] =>
      isGrouped
        ? [
            heading('conflicts'),
            ...conflictRows,
            ...(otherRows.length > 0 ? [heading('others'), ...otherRows] : []),
            ...(parts.clean.length > 0 ? [heading('clean'), ...cleanRows] : []),
          ]
        : otherRows,
    [isGrouped, conflictRows, otherRows, cleanRows, parts.clean.length],
  );

  function drawGroup(group: string) {
    if (group === 'conflicts') {
      const open = [...left.values()].filter(Boolean).length;
      const state = open > 0 ? `${open} with conflicts left` : 'all solved';
      const detail = left.size > 0 ? `${count(left.size, 'file')}, ${state}` : 'None';
      return <Heading title="Conflicts" detail={detail} />;
    }
    if (group === 'others') {
      const detail = count(parts.others.length, 'file');
      return <Heading title="Changed beyond the merge" detail={detail} isLater />;
    }
    const Chevron = isOpen ? ChevronDown : ChevronRight;
    return (
      <button
        type="button"
        className={styles.group}
        data-later
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
      >
        <Chevron size={16} aria-hidden />
        Merged without conflicts
        <span className={styles.detail}>{count(parts.clean.length, 'file')}</span>
      </button>
    );
  }

  function drawState({ path }: ChangedFile) {
    const isLeft = left.get(path);
    if (isLeft === undefined) return null;
    return (
      <span className={styles.state} data-file-state>
        {isLeft ? (
          <StatusMark kind="attention">Conflicts left</StatusMark>
        ) : (
          <StatusMark kind="success">Solved</StatusMark>
        )}
      </span>
    );
  }

  return { rows, drawGroup, drawState };
}

const none: ChangedFile[] = [];

const heading = (group: string): Row => ({
  type: 'group',
  key: `group:${group}`,
  path: undefined,
  group,
});

interface HeadingProps {
  title: string;
  detail: string;
  isLater?: boolean;
}

function Heading({ title, detail, isLater }: HeadingProps) {
  return (
    <h2 className={styles.group} data-later={isLater}>
      {title}
      <span className={styles.detail}>{detail}</span>
    </h2>
  );
}
