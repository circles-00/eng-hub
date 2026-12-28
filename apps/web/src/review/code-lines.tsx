import { type DiffLine, type Span, wordChanges } from '@eng/diff';
import { memo, useMemo } from 'react';
import styles from './diff.module.css';
import { sideOf } from './selection';
import { piecesOf, type Tokens } from './tokens';

const signs = { same: '', added: '+', removed: '−' };

interface CodeProps {
  path: string;
  hunk: number | undefined;
  line: DiffLine;
  /** The line it replaced, or that replaced it. */
  counterpart: DiffLine | undefined;
  tokens: Tokens | undefined;
  selected: boolean;
  isNew: boolean;
  /** One half of a side-by-side row shows one number. */
  half?: 'old' | 'new' | undefined;
}

/** One line of code with its numbers. Only the lines on the screen exist. */
export const Code = memo(function Code({
  path,
  hunk,
  line,
  counterpart,
  tokens,
  selected,
  isNew,
  half,
}: CodeProps) {
  const { kind, text } = line;
  const changed = useMemo(() => changedWords(line, counterpart), [line, counterpart]);
  const pieces = useMemo(() => piecesOf(text, tokens, changed), [text, tokens, changed]);
  const side = sideOf(line);
  const old = kind === 'added' ? undefined : line.old;
  const added = kind === 'removed' ? undefined : line.new;
  const canComment = hunk !== undefined;
  const number = half ? (half === 'old' ? old : added) : line[side];

  return (
    <div
      className={half ? `${styles.line} ${styles.half}` : styles.line}
      data-kind={kind}
      data-selected={selected || undefined}
      {...(canComment && {
        'data-hunk': hunk,
        'data-path': path,
        'data-side': side,
        'data-old': old,
        'data-new': added,
      })}
    >
      {canComment ? (
        // By keyboard, lines are chosen with j, k and the arrows.
        <button
          type="button"
          className={styles.numbers}
          tabIndex={-1}
          aria-label={`Comment on line ${line[side]}${side === 'old' ? ', before the change' : ''}`}
        >
          <Numbers old={old} added={added} number={number} half={half !== undefined} />
        </button>
      ) : (
        <span className={styles.numbers}>
          <Numbers old={old} added={added} number={number} half={half !== undefined} />
        </span>
      )}
      <span className={styles.sign}>
        {signs[kind]}
        {isNew && <span title="New since your last look">•</span>}
      </span>
      <code className={styles.code}>
        {pieces.map(({ text: part, kind: token, changed: isChanged }, index) =>
          token || isChanged ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of a line never move.
            <span key={index} data-token={token || undefined} data-changed={isChanged || undefined}>
              {part}
            </span>
          ) : (
            part
          ),
        )}
        {line.endsWithoutNewline && (
          <span className={styles.noNewline}> No line break at the end</span>
        )}
      </code>
    </div>
  );
});

interface NumbersProps {
  old: number | undefined;
  added: number | undefined;
  /** The one to show where there is no room for both. */
  number: number | undefined;
  half: boolean;
}

/** The styles write them, so that they are not copied along with the code. */
function Numbers({ old, added, number, half }: NumbersProps) {
  if (half) return <span data-number={number} />;
  return (
    <>
      <span className={styles.both} data-number={old} />
      <span className={styles.both} data-number={added} />
      <span className={styles.single} data-number={number} />
    </>
  );
}

const nothing: readonly Span[] = [];

function changedWords(line: DiffLine, counterpart: DiffLine | undefined): readonly Span[] {
  if (!counterpart || line.kind === 'same') return nothing;
  const isOld = line.kind === 'removed';
  const [before, after] = isOld ? [line, counterpart] : [counterpart, line];
  return wordChanges(before.text, after.text)?.[isOld ? 'old' : 'new'] ?? nothing;
}
