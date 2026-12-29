import { ArrowUpRight, type LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import styles from './icon-button.module.css';
import { isWebUrl } from './link';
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

/** An `ExternalLink` where there is no room for its words. Without a web address there is nothing. */
export function ExternalIconLink({ label, href }: { label: string; href: string }) {
  if (!isWebUrl(href)) return null;
  return (
    <Tooltip text={label}>
      <a
        className={styles.button}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${label} (opens in a new tab)`}
      >
        <ArrowUpRight size={16} aria-hidden />
      </a>
    </Tooltip>
  );
}
