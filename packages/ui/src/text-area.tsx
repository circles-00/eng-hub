import type { ComponentProps } from 'react';
import { Field, type FieldProps } from './field';
import styles from './field.module.css';

type TextAreaProps = FieldProps &
  Omit<
    ComponentProps<'textarea'>,
    'aria-describedby' | 'aria-invalid' | 'className' | 'id' | 'style'
  >;

/** Grows with what is typed, up to 40% of the screen. */
export function TextArea({ label, hideLabel, hint, error, ...props }: TextAreaProps) {
  return (
    <Field label={label} hideLabel={hideLabel} hint={hint} error={error}>
      {(control) => (
        <textarea {...props} {...control} className={`${styles.control} ${styles.area}`} />
      )}
    </Field>
  );
}
