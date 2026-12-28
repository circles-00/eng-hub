import { Check } from 'lucide-react';
import { Choice, type ChoiceProps } from './choice';
import styles from './choice.module.css';

/** Picks something that takes effect later, such as when a form is sent. */
export function Checkbox(props: ChoiceProps) {
  const glyph = <Check className={styles.check} size={12} strokeWidth={3} aria-hidden />;
  return <Choice {...props} look="checkbox" glyph={glyph} />;
}
