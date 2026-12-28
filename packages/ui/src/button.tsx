import { Loader, type LucideIcon } from 'lucide-react';
import { Slot } from 'radix-ui';
import { type ComponentProps, cloneElement, type MouseEvent, type ReactNode } from 'react';
import styles from './button.module.css';
import type { Opener } from './opener';
import hidden from './styles/hidden.module.css';

interface Look {
  /**
   * One `main` per screen. `approve` and `danger` need an icon, as colour alone says too little.
   * `danger-filled` is only for the last button of a confirmation.
   */
  variant?: 'main' | 'normal' | 'quiet' | 'approve' | 'danger' | 'danger-filled';
  icon?: LucideIcon | undefined;
}

interface ButtonProps extends Look, Omit<ComponentProps<'button'>, 'className' | 'style'> {
  /** Its action is running. It keeps its size and the focus, and ignores presses. */
  pending?: boolean;
}

export function Button({
  variant = 'normal',
  icon,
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
      <Label icon={icon}>{children}</Label>
      {pending && (
        <>
          <Loader className={styles.spinner} size={16} aria-hidden />
          <span className={hidden.hidden}>working</span>
        </>
      )}
    </button>
  );
}

/** An action that is another page. */
export function ButtonLink({
  variant = 'normal',
  icon,
  link,
  children,
}: Look & { link: Opener; children: ReactNode }) {
  return (
    <Slot.Root className={`${styles.button} ${styles[variant]}`}>
      {cloneElement(link, undefined, <Label icon={icon}>{children}</Label>)}
    </Slot.Root>
  );
}

function Label({ icon: Icon, children }: { icon: LucideIcon | undefined; children: ReactNode }) {
  return (
    <span className={styles.label}>
      {Icon && <Icon size={16} aria-hidden />}
      {children}
    </span>
  );
}

// Also stops a form from being sent twice.
function ignorePress(event: MouseEvent) {
  event.preventDefault();
}
