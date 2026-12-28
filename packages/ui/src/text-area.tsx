import type { ComponentProps } from 'react';
import { Field, type FieldProps } from './field';
import styles from './field.module.css';

type TextAreaProps = FieldProps &
  Omit<
    ComponentProps<'textarea'>,
    'aria-describedby' | 'aria-invalid' | 'className' | 'id' | 'style'
  > & {
    /** For a whole file: in the code font, and up to 70% of the screen. */
    file?: boolean;
  };

/** Grows with what is typed, up to 40% of the screen. */
export function TextArea({ label, hideLabel, hint, error, file = false, ...props }: TextAreaProps) {
  return (
    <Field label={label} hideLabel={hideLabel} hint={hint} error={error}>
      {(control) => (
        <textarea
          {...props}
          {...control}
          className={`${styles.control} ${styles.area} ${file ? styles.file : ''}`}
        />
      )}
    </Field>
  );
}
