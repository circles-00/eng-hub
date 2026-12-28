import { ChevronDown } from 'lucide-react';
import { type RefObject, useEffect, useRef } from 'react';
import { Field, type FieldProps } from './field';
import field from './field.module.css';
import styles from './select.module.css';

interface SelectProps<Value extends string> extends FieldProps {
  options: readonly { value: Value; label: string; disabled?: boolean }[];
  value: Value;
  onChange: (value: Value) => void;
  disabled?: boolean;
}

/** The browser's own select. Radix's needs an inline style, which the hub refuses (decision 0004). */
export function Select<Value extends string>({
  options,
  value,
  onChange,
  disabled,
  ...props
}: SelectProps<Value>) {
  const ref = useRef<HTMLSelectElement>(null);
  useEffect(() => keepEscape(ref), []);

  function choose(chosen: string) {
    const option = options.find((candidate) => candidate.value === chosen);
    if (option) onChange(option.value);
  }

  return (
    <Field {...props}>
      {(control) => (
        <div className={styles.select}>
          <select
            {...control}
            ref={ref}
            className={field.control}
            value={value}
            disabled={disabled}
            onChange={(event) => choose(event.target.value)}
          >
            {options.map((option) => (
              <option key={option.value} value={option.value} disabled={option.disabled}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDown size={16} aria-hidden />
        </div>
      )}
    </Field>
  );
}

/** Escape closes only the open list. A dialog around it would otherwise see the key first and close. */
function keepEscape(ref: RefObject<HTMLSelectElement | null>) {
  if (!CSS.supports('selector(:open)')) return;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && ref.current?.matches(':open')) event.stopPropagation();
  };
  window.addEventListener('keydown', onKeyDown, { capture: true });
  return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
}
