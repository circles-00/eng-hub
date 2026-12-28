import type { ChangedFile, ConversationItem } from '@eng/contracts';
import { useMemo } from 'react';
import { collectNotes } from '../review/collect-notes';
import { DiffView } from '../review/diff-view';
import type { Row } from '../review/rows';
import { useLinesFrom } from '../review/use-file-lines';
import { useRows } from '../review/use-rows';
import styles from './conversation.module.css';

type Step = ConversationItem & { kind: 'step' };

const nothing = () => {};
const tallest = 360;
const heightOf = (rows: readonly Row[]) =>
  rows.reduce((height, { type }) => height + (type === 'line' ? 24 : 48), 0);

/** What one step changed in files, as the review screen shows it. */
export function StepChanges({ step }: { step: Step }) {
  const { id, changes } = step;
  const files = useMemo(() => changes.map(fileOf), [changes]);
  const lines = useLinesFrom({
    key: ['step-changes', id, changes],
    commit: id,
    readPatches: async () => ({
      patches: changes.map(({ path, patch }) => ({ path, patch, newLines: [] })),
      next: null,
    }),
    // The rest of the file is not part of the conversation.
    readLines: async () => ({ lines: [], total: 0 }),
  });
  const notes = useMemo(() => collectNotes({ files, threads: [], remarks: [] }, []), [files]);
  const all = useRows({ files, lines, notes, split: false, isCollapsed: () => false });
  const rows = useMemo(() => all.filter(({ type }) => type !== 'gap'), [all]);
  return (
    <div className={styles.changes} style={{ height: Math.min(tallest, heightOf(rows)) }}>
      <DiffView
        label={`Changes in ${changes.map(({ path }) => path).join(', ')}`}
        rows={rows}
        lines={lines}
        wrap
        stickyHeader={false}
        selection={undefined}
        onSelect={nothing}
        onComment={nothing}
        canComment={false}
        jump={undefined}
        onJumped={nothing}
        onTopChange={nothing}
        onToggleFile={nothing}
        fileActions={() => null}
        drawNote={() => null}
      />
    </div>
  );
}

export function countLines(changes: Step['changes']) {
  const lines = changes.flatMap(({ patch }) => patch?.split('\n') ?? []);
  const count = (sign: string) => lines.filter((line) => line.startsWith(sign)).length;
  return { additions: count('+'), deletions: count('-') };
}

function fileOf(change: Step['changes'][number]): ChangedFile {
  const { path, status, patch } = change;
  return {
    path,
    oldPath: path,
    status,
    ...countLines([change]),
    oldMode: null,
    newMode: null,
    generated: false,
    omitted: patch === null ? 'too_large' : null,
    viewed: false,
    sinceLook: null,
  };
}
