import { IconButton, TextField } from '@eng/ui';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { type KeyboardEvent, useState } from 'react';
import styles from './terminals.module.css';
import type { Board } from './use-board';

/** Looks through the current terminal, also through what was scrolled away. */
export function FindBar({ board }: { board: Board }) {
  const [wanted, setWanted] = useState('');
  const [found, setFound] = useState({ at: 0, of: 0 });
  const find = (text: string, step: 1 | -1) =>
    setFound(board.handle()?.find(text, step) ?? { at: 0, of: 0 });
  const close = () => {
    board.setFinding(false);
    board.handle()?.focus();
  };

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') close();
    if (event.key === 'Enter') find(wanted, event.shiftKey ? 1 : -1);
  }

  return (
    <search className={styles.find}>
      <TextField
        label="Search the terminal"
        hideLabel
        placeholder="Search the terminal"
        value={wanted}
        autoFocus
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        onKeyDown={onKeyDown}
        onChange={({ target }) => {
          setWanted(target.value);
          find(target.value, -1);
        }}
      />
      <span className={styles.count} role="status">
        {wanted !== '' && (found.of === 0 ? 'Nothing' : `${found.at} of ${found.of}`)}
      </span>
      <IconButton
        label="Older"
        icon={ChevronUp}
        disabled={found.of === 0}
        onClick={() => find(wanted, -1)}
      />
      <IconButton
        label="Newer"
        icon={ChevronDown}
        disabled={found.of === 0}
        onClick={() => find(wanted, 1)}
      />
      <IconButton label="Close search" icon={X} onClick={close} />
    </search>
  );
}
