import type { ComponentProps } from 'react';
import { Field, type FieldProps } from './field';
import styles from './field.module.css';

type TextFieldProps = FieldProps &
  Omit<ComponentProps<'input'>, 'aria-describedby' | 'aria-invalid' | 'className' | 'id' | 'style'>;

export function TextField({ label, hideLabel, hint, error, ...props }: TextFieldProps) {
  return (
    <Field label={label} hideLabel={hideLabel} hint={hint} error={error}>
      {(control) => <input type="text" {...props} {...control} className={styles.control} />}
    </Field>
  );
}
