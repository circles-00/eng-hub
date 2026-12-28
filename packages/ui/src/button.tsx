import { Loader, type LucideIcon } from 'lucide-react';
import type { ComponentProps, MouseEvent } from 'react';
import styles from './button.module.css';
import hidden from './styles/hidden.module.css';

interface ButtonProps extends Omit<ComponentProps<'button'>, 'className' | 'style'> {
  variant?: 'main' | 'quiet' | 'danger';
  icon?: LucideIcon;
  /** Its action is running. It keeps its size and the focus, and ignores presses. */
  pending?: boolean;
}

export function Button({
  variant = 'quiet',
  icon: Icon,
  pending = false,
  children,
  onClick,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={`${styles.button} ${styles[variant]}`}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      onClick={pending ? ignorePress : onClick}
    >
      <span className={styles.label}>
        {Icon && <Icon size={16} aria-hidden />}
        {children}
      </span>
      {pending && (
        <>
          <Loader className={styles.spinner} size={16} aria-hidden />
          <span className={hidden.hidden}>working</span>
        </>
      )}
    </button>
  );
}

// Also stops a form from being sent twice.
function ignorePress(event: MouseEvent) {
  event.preventDefault();
}
