import { Button, Dialog } from '@eng/ui';
import styles from '../review/shortcuts.module.css';

/** Keys, and what they do. */
export type KeyList = readonly (readonly [keys: readonly string[], meaning: string])[];

interface KeysDialogProps {
  keys: KeyList;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function KeysDialog({ keys: all, open, onOpenChange }: KeysDialogProps) {
  return (
    <Dialog
      title="Keyboard shortcuts"
      open={open}
      onOpenChange={onOpenChange}
      actions={<Button onClick={() => onOpenChange(false)}>Close the list</Button>}
    >
      <dl className={styles.keys}>
        {all.map(([keys, meaning]) => (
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
