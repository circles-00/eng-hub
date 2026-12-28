import type { ConversationItem } from '@eng/contracts';
import { type DiffLine, parseHunks } from '@eng/diff';
import { Button, Dialog } from '@eng/ui';
import { Maximize2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import styles from './step-diff.module.css';
import { useOpened } from './use-opened';
import { usePhone } from './use-phone';

type Changes = (ConversationItem & { kind: 'step' })['changes'];
type Change = Changes[number];

/** What a step shows of each file before the user asks for more. */
const firstLines = 14;
const firstFiles = 3;

const signs = { same: ' ', added: '+', removed: '−' };

/** What one step changed in files, right in the conversation. */
export function StepDiff({ changes, part }: { changes: Changes; part: string }) {
  const [isAll, setAll] = useOpened(`${part}/files`);
  const withDiff = changes.filter(({ patch }) => patch !== null);
  const without = changes.filter(({ patch }) => patch === null);
  const shown = isAll ? withDiff : withDiff.slice(0, firstFiles);
  const left = withDiff.length - shown.length;
  return (
    <section
      className={styles.files}
      aria-label={`Changes in ${changes.map(({ path }) => path).join(', ')}`}
    >
      {shown.map((change) => (
        <FileDiff key={change.path} change={change} part={`${part}/${change.path}`} />
      ))}
      {left > 0 && (
        <div>
          <Button onClick={() => setAll(true)}>
            {`Show ${left} more ${left === 1 ? 'file' : 'files'}`}
          </Button>
        </div>
      )}
      {without.length > 0 && (
        <div className={styles.without}>
          <p>
            {withDiff.length > 0 ? 'Also changed' : 'Changed'}, but their lines were not kept with
            this step:
          </p>
          <ul>
            {without.map(({ path, status }) => (
              <li key={path}>
                <code>{path}</code>
                {status !== 'modified' && ` (${status})`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function FileDiff({ change, part }: { change: Change; part: string }) {
  const { path, patch, status } = change;
  const isPhone = usePhone();
  const [isAll, setAll] = useOpened(part);
  const [isOpen, setOpen] = useState(false);
  const hunks = useMemo(() => parseHunks(patch ?? ''), [patch]);
  const count = hunks.reduce((sum, { lines }) => sum + lines.length, 0);
  const { additions, deletions } = countLines([change]);
  const most = isAll ? count : firstLines;
  // A phone has no room for a long one between the messages.
  const showRest = () => (isPhone ? setOpen(true) : setAll(true));
  return (
    <div className={styles.file}>
      <div className={styles.name}>
        <span className={styles.path}>{path}</span>
        {status !== 'modified' && <span>{status === 'added' ? 'New' : 'Removed'}</span>}
        <span className={styles.count}>
          +{additions} −{deletions}
        </span>
        <button
          type="button"
          className={styles.open}
          aria-label={`Open the changes in ${path}`}
          onClick={() => setOpen(true)}
        >
          <Maximize2 size={16} aria-hidden />
        </button>
      </div>
      <Lines hunks={hunks} most={most} />
      {count > most && (
        <button type="button" className={styles.more} onClick={showRest}>
          {`Show all ${count} lines`}
        </button>
      )}
      {isOpen && (
        <Dialog title={path} size="full" open onOpenChange={setOpen}>
          <div className={styles.whole}>
            <Lines hunks={hunks} most={count} />
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Lines({ hunks, most }: { hunks: ReturnType<typeof parseHunks>; most: number }) {
  let left = most;
  return (
    <div className={styles.lines}>
      {hunks.map(({ lines, oldStart, newStart }, index) => {
        if (left <= 0) return null;
        const shown = lines.slice(0, left);
        left -= shown.length;
        return (
          <div key={`${oldStart}/${newStart}`} className={styles.hunk} data-first={index === 0}>
            {shown.map((line, at) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a change never gets other lines.
              <Line key={at} line={line} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Line({ line }: { line: DiffLine }) {
  const { kind, text } = line;
  return (
    <div className={styles.line} data-kind={kind}>
      <span className={styles.number}>{kind === 'removed' ? line.old : line.new}</span>
      <span className={styles.sign}>{signs[kind]}</span>
      <span className={styles.code}>{text}</span>
    </div>
  );
}

export function countLines(changes: Changes) {
  const lines = changes.flatMap(({ patch }) => patch?.split('\n') ?? []);
  const count = (sign: string) => lines.filter((line) => line.startsWith(sign)).length;
  return { additions: count('+'), deletions: count('-') };
}
