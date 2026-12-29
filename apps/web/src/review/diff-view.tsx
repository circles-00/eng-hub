import type { ChangedFile } from '@eng/contracts';
import type { DiffLine } from '@eng/diff';
import { Button } from '@eng/ui';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowRight, UnfoldVertical } from 'lucide-react';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Code } from './code-lines';
import styles from './diff.module.css';
import { FileHeader } from './file-header';
import { createHighlighter, type Highlighter } from './highlighter';
import type { Note, Row } from './rows';
import { isSelected, type Selection } from './selection';
import type { FileLinesSource } from './use-file-lines';
import { useLinePointer } from './use-line-pointer';

const headerHeight = 48;
const step = 20;

/** Where to scroll to, once that row exists. */
export interface Jump {
  key: string;
  /** `note` leaves some of the code before it in sight. `center` is for keys, which then act here. */
  align: 'start' | 'center' | 'auto' | 'note';
}

interface DiffViewProps {
  label: string;
  rows: Row[];
  lines: FileLinesSource;
  wrap: boolean;
  /** Keeps the name of the file at the top. Not needed where the page shows it. */
  stickyHeader: boolean;
  overview?: ReactNode;
  selection: Selection | undefined;
  onSelect: (selection: Selection | undefined) => void;
  onComment: (selection: Selection) => void;
  canComment: boolean;
  jump: Jump | undefined;
  onJumped: () => void;
  /** The first row that can be seen. */
  onTopChange: (index: number) => void;
  onToggleFile: (path: string, collapsed: boolean) => void;
  fileActions: (file: ChangedFile) => ReactNode;
  drawNote: (note: Note) => ReactNode;
  /** As high as the header of a file. */
  drawGroup?: (group: string) => ReactNode;
  /** What the button at the end of the file does, where files are shown one at a time. */
  next?: { label: string; run: () => void } | undefined;
}

/** Code as one long list, of which only the part on the screen is drawn. */
export function DiffView(props: DiffViewProps) {
  const { label, rows, lines, wrap, stickyHeader, selection, jump, onJumped, onTopChange } = props;
  const scroller = useRef<HTMLElement>(null);
  const highlighter = useHighlighter();
  const measure = useMeasure(scroller);
  const isSplit = useMemo(() => rows.some(({ type }) => type === 'pair'), [rows]);
  const fileStarts = useMemo(
    () => rows.flatMap(({ type }, index) => (type === 'file' || type === 'group' ? index : [])),
    [rows],
  );

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey: useCallback((index: number) => rows[index]?.key ?? index, [rows]),
    estimateSize: (index) => estimate(rows[index], wrap || isSplit ? measure : undefined, isSplit),
    overscan: 12,
    scrollPaddingStart: stickyHeader ? headerHeight : 0,
    // So that the last file can be scrolled to the top, which makes it the current one.
    paddingEnd: stickyHeader ? Math.max(0, measure.height - headerHeight * 3) : 0,
  });
  const items = virtualizer.getVirtualItems();

  const top = virtualizer.range?.startIndex ?? 0;
  const stuck = (stickyHeader && fileStarts.findLast((start) => start <= top)) || -1;
  useEffect(() => onTopChange(top), [top, onTopChange]);

  useLayoutEffect(() => {
    if (!jump) return;
    let index = rows.findIndex(({ key }) => key === jump.key);
    if (index < 0) return;
    // Below a file's name, which then stays at the top.
    const isFile = stickyHeader && rows[index]?.type === 'file';
    if (isFile) index = Math.min(index + 1, rows.length - 1);
    if (jump.align === 'note') {
      let room = measure.height / 3;
      while (index > 0 && rows[index - 1]?.type !== 'file') {
        room -= virtualizer.measurementsCache[index - 1]?.size ?? 0;
        if (room < 0) break;
        index -= 1;
      }
    }
    virtualizer.scrollToIndex(index, { align: jump.align === 'note' ? 'start' : jump.align });
    if (jump.align === 'center') scroller.current?.focus({ preventScroll: true });
    onJumped();
  }, [jump, rows, virtualizer, stickyHeader, onJumped, measure.height]);

  const shownPaths = [...new Set(items.map(({ index }) => rows[index]?.path))].join('\n');
  useEffect(() => {
    for (const path of shownPaths.split('\n').reverse())
      highlighter?.ask(path, lines.blocksOf(path));
  }, [shownPaths, highlighter, lines]);

  const pointer = useLinePointer({ scroller, onSelect: props.onSelect, onChoose: props.onComment });

  const draw = (row: Row) => {
    const code = (line: DiffLine, half?: 'old' | 'new', counterpart?: DiffLine) =>
      (row.type === 'line' || row.type === 'pair') && (
        <Code
          path={row.path}
          hunk={props.canComment ? row.hunk : undefined}
          line={line}
          counterpart={counterpart}
          tokens={highlighter?.tokensOf(line)}
          selected={isSelected(selection, row.path, line)}
          isNew={row.isNew && line.kind === 'added'}
          half={half}
        />
      );
    switch (row.type) {
      case 'overview':
        return <div className={styles.wide}>{props.overview}</div>;
      case 'group':
        return <div className={styles.wide}>{props.drawGroup?.(row.group)}</div>;
      case 'file':
        return (
          <FileHeader
            file={row.file}
            collapsed={row.collapsed}
            onToggle={() => props.onToggleFile(row.path, !row.collapsed)}
            actions={props.fileActions(row.file)}
          />
        );
      case 'line':
        return code(row.line, undefined, row.counterpart);
      case 'pair': {
        const { left, right } = row;
        return (
          <div className={styles.pair}>
            {left ? code(left, 'old', right) : <div className={styles.none} />}
            {right ? code(right, 'new', left) : <div className={styles.none} />}
          </div>
        );
      }
      case 'gap':
        return <Gap row={row} show={(start, end) => lines.showContext(row.path, start, end)} />;
      case 'message':
        return <p className={`${styles.wide} ${styles.message}`}>{explain(row)}</p>;
      case 'note':
        return <div className={styles.wide}>{props.drawNote(row.note)}</div>;
      case 'end':
        return (
          props.next && (
            <div className={`${styles.wide} ${styles.end}`}>
              <Button icon={ArrowRight} onClick={props.next.run}>
                {props.next.label}
              </Button>
            </div>
          )
        );
    }
  };

  const stuckRow = rows[stuck];
  return (
    <section
      ref={scroller}
      className={styles.scroller}
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it.
      tabIndex={0}
      data-wrap={wrap || isSplit || undefined}
      {...(props.canComment && pointer)}
    >
      <div className={styles.rows} style={{ height: virtualizer.getTotalSize() }}>
        {stuckRow && <div className={styles.stuck}>{draw(stuckRow)}</div>}
        {items.map(({ index, key, start }) => {
          const row = rows[index];
          return (
            row &&
            index !== stuck && (
              <div
                key={key}
                ref={virtualizer.measureElement}
                data-index={index}
                className={styles.row}
                style={{ transform: `translateY(${start}px)` }}
              >
                {draw(row)}
              </div>
            )
          );
        })}
      </div>
    </section>
  );
}

/** Undefined for a moment at first. Code is shown without colours until then. */
function useHighlighter(): Highlighter | undefined {
  const [highlighter, setHighlighter] = useState<Highlighter>();
  useEffect(() => {
    const created = createHighlighter();
    setHighlighter(created);
    return created.stop;
  }, []);
  useSyncExternalStore(highlighter?.subscribe ?? neverChanges, () => highlighter?.version() ?? 0);
  return highlighter;
}

const neverChanges = () => () => {};

interface Measure {
  /** Of the part that can be seen. */
  height: number;
  lineHeight: number;
  /** How many characters fit beside each other. */
  columns: number;
}

/** What it takes to guess the height of a line before it is drawn, so that scrolling stays calm. */
function useMeasure(scroller: { current: HTMLElement | null }): Measure {
  const [found, setFound] = useState<Measure>({ height: 0, lineHeight: 20, columns: 100 });
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const isCoarse = matchMedia('(pointer: coarse)').matches;
      const gutter = element.clientWidth < 640 ? 72 : 120;
      const columns = Math.max(20, Math.floor((element.clientWidth - gutter) / 7.8));
      setFound((last) =>
        last.columns === columns && last.height === element.clientHeight
          ? last
          : { height: element.clientHeight, lineHeight: isCoarse ? 24 : 20, columns },
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [scroller]);
  return found;
}

function estimate(row: Row | undefined, measure: Measure | undefined, isSplit: boolean): number {
  const lineHeight = measure?.lineHeight ?? 20;
  if (row?.type === 'line' || row?.type === 'pair') {
    if (!measure) return lineHeight;
    const longest =
      row.type === 'line'
        ? row.line.text.length
        : Math.max(row.left?.text.length ?? 0, row.right?.text.length ?? 0);
    const columns = isSplit ? measure.columns / 2 : measure.columns;
    return lineHeight * Math.max(1, Math.ceil(longest / columns));
  }
  if (row?.type === 'file' || row?.type === 'group') return headerHeight;
  if (row?.type === 'overview') return 300;
  if (row?.type === 'note') return 96;
  return 40;
}

interface GapProps {
  row: Row & { type: 'gap' };
  show: (start: number, end?: number) => void;
}

function Gap({ row: { start, end }, show }: GapProps) {
  const count = end === undefined ? undefined : end - start + 1;
  return (
    <div className={`${styles.wide} ${styles.gap}`}>
      <UnfoldVertical size={16} aria-hidden />
      {count !== undefined && end !== undefined && count <= step * 2 ? (
        <button type="button" onClick={() => show(start, end)}>
          {count === 1 ? 'Show 1 line' : `Show ${count} lines`}
        </button>
      ) : (
        <>
          <button type="button" onClick={() => show(start)}>
            Show {step} more
          </button>
          {end !== undefined && (
            <button type="button" onClick={() => show(end - step + 1, end)}>
              {step} above the next change
            </button>
          )}
          {count !== undefined && count <= 2_000 && (
            <button type="button" onClick={() => show(start, end)}>
              All {count}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function explain({ file, isLoading }: Row & { type: 'message' }): string {
  if (file.omitted === 'binary') return 'This is not a text file, so there are no lines to show.';
  if (file.omitted === 'too_large') return 'This file is too large to show here.';
  if (file.omitted === 'unchanged') {
    return file.status === 'removed'
      ? 'It is gone, as it was before the merge.'
      : 'It is as it was before the merge, so nothing of the merge is in it.';
  }
  if (isLoading) return 'Loading the lines';
  if (file.oldMode && file.newMode && file.oldMode !== file.newMode) {
    return `Only its permissions changed, from ${file.oldMode} to ${file.newMode}.`;
  }
  if (file.status === 'renamed') return `Only its name changed. It was ${file.oldPath}.`;
  return 'No lines changed.';
}
