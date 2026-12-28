import { Button, Dialog } from '@eng/ui';
import { useEffect, useEffectEvent } from 'react';
import styles from './shortcuts.module.css';

const shortcuts = [
  [['j', 'k'], 'Next or previous change in the code'],
  [['n', 'p'], 'Next or previous finding'],
  [[']', '['], 'Next or previous file'],
  [['v'], 'Mark the file as viewed, or not'],
  [['c'], 'Comment on the chosen lines'],
  [['f'], 'Ask a follow-up on the chosen lines or finding'],
  [['a'], 'Accept the finding, or undo that'],
  [['e'], 'Edit the finding'],
  [['x'], 'Dismiss the finding, or undo that'],
  [['?'], 'Show this list'],
] as const;

const others = [
  [['Shift ↓ or ↑'], 'Choose more lines'],
  [['Ctrl Enter'], 'Save what you are typing'],
  [['Esc'], 'Choose nothing'],
] as const;

type Key = (typeof shortcuts)[number][0][number] | 'ArrowDown' | 'ArrowUp' | 'Escape';

/** Runs these unless the user is typing, or a dialog or menu is open. */
export function useShortcuts(actions: Record<Key, () => void>): void {
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const target = event.target as Element;
    if (target.closest?.('input:not([type=checkbox]), textarea, select')) return;
    if (document.querySelector('[role=dialog], [role=menu]')) return;
    const isArrow = event.key === 'ArrowDown' || event.key === 'ArrowUp';
    if (isArrow !== event.shiftKey && event.key !== '?') return;
    if (!Object.hasOwn(actions, event.key)) return;
    event.preventDefault();
    actions[event.key as Key]();
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => press(event);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

interface ShortcutsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ShortcutsDialog({ open, onOpenChange }: ShortcutsDialogProps) {
  return (
    <Dialog
      title="Keyboard shortcuts"
      open={open}
      onOpenChange={onOpenChange}
      actions={<Button onClick={() => onOpenChange(false)}>Close the list</Button>}
    >
      <dl className={styles.keys}>
        {[...shortcuts, ...others].map(([keys, meaning]) => (
          <div key={meaning}>
            <dt>
              {keys.map((key) => (
                <kbd key={key}>{key}</kbd>
              ))}
            </dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
