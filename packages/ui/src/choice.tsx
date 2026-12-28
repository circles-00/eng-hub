import { type ComponentProps, type ReactNode, useId } from 'react';
import styles from './choice.module.css';

export interface ChoiceProps
  extends Omit<
    ComponentProps<'input'>,
    'aria-describedby' | 'children' | 'className' | 'role' | 'size' | 'style' | 'type'
  > {
  label: string;
  hint?: string;
}

interface Props extends ChoiceProps {
  look: 'checkbox' | 'switch';
  /** Drawn over the input to show its state. */
  glyph: ReactNode;
}

/** A yes or no input with its label. The whole of it can be pressed. */
export function Choice({ label, hint, look, glyph, ...input }: Props) {
  const id = useId();
  const hintId = `${id}-hint`;

  return (
    <label className={styles.choice}>
      <span className={styles.control}>
        <input
          {...input}
          type="checkbox"
          role={look === 'switch' ? 'switch' : undefined}
          className={styles[look]}
          aria-labelledby={id}
          aria-describedby={hint && hintId}
        />
        {glyph}
      </span>
      <span id={id}>{label}</span>
      {hint && (
        <span id={hintId} className={styles.hint}>
          {hint}
        </span>
      )}
    </label>
  );
}
