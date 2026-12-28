import type { LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import styles from './icon-button.module.css';
import { Tooltip } from './tooltip';

interface IconButtonProps
  extends Omit<ComponentProps<'button'>, 'aria-label' | 'children' | 'className' | 'style'> {
  /** Names the button, and is its tooltip. */
  label: string;
  icon: LucideIcon;
}

/** For a toggle, pass `aria-pressed` and keep the label the same in both states. */
export function IconButton({ label, icon: Icon, ...props }: IconButtonProps) {
  return (
    <Tooltip text={label}>
      <button type="button" {...props} className={styles.button} aria-label={label}>
        <Icon size={16} aria-hidden />
      </button>
    </Tooltip>
  );
}
