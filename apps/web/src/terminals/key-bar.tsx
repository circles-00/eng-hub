import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CornerDownLeft,
  type LucideIcon,
} from 'lucide-react';
import styles from './terminals.module.css';

const keys: { name: string; text: string; show: string | LucideIcon }[] = [
  { name: 'Esc', text: '\u001b', show: 'Esc' },
  { name: 'Tab', text: '\t', show: 'Tab' },
  { name: 'Left', text: '\u001b[D', show: ArrowLeft },
  { name: 'Up', text: '\u001b[A', show: ArrowUp },
  { name: 'Down', text: '\u001b[B', show: ArrowDown },
  { name: 'Right', text: '\u001b[C', show: ArrowRight },
  { name: 'Ctrl C', text: '\u0003', show: 'Ctrl C' },
  { name: 'Enter', text: '\r', show: CornerDownLeft },
];

/** The keys that a terminal needs, in one row, so that no keyboard has to have them. */
export function KeyBar({ onKey }: { onKey: (text: string) => void }) {
  return (
    <div className={styles.keys} role="toolbar" aria-label="Keys for the terminal">
      {keys.map(({ name, text, show: Show }) => (
        <button
          key={name}
          type="button"
          aria-label={name}
          // Keeps the focus in the prompt, and so the keyboard open.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onKey(text)}
        >
          {typeof Show === 'string' ? Show : <Show size={20} aria-hidden />}
        </button>
      ))}
    </div>
  );
}
