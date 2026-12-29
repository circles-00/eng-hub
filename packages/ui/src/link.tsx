import { ArrowUpRight } from 'lucide-react';
import { Slot } from 'radix-ui';
import type { ComponentProps, ReactElement } from 'react';
import styles from './link.module.css';

interface OwnProps {
  /** Not part of a sentence, so it gets a full touch target. */
  standalone?: boolean;
}

/** Give it one router link as its child, for a page of ours. */
export function Link({ standalone = false, children }: OwnProps & { children: ReactElement }) {
  return <Slot.Root className={linkClass(standalone)}>{children}</Slot.Root>;
}

interface ExternalLinkProps
  extends OwnProps,
    Omit<ComponentProps<'a'>, 'className' | 'rel' | 'style' | 'target'> {
  href: string;
}

/** Leaves the app, so it opens beside it. Only `http:` and `https:` addresses become links. */
export function ExternalLink({ standalone = false, children, ...props }: ExternalLinkProps) {
  if (!isWebUrl(props.href)) return <span>{children}</span>;
  return (
    <a {...props} className={linkClass(standalone)} target="_blank" rel="noopener noreferrer">
      {children}
      {/* Joins them, so that the arrow never stands alone on a line. */}
      {'\u2060'}
      <ArrowUpRight size={16} role="img" aria-label="(opens in a new tab)" />
    </a>
  );
}

export function isWebUrl(href: string): boolean {
  try {
    const { protocol } = new URL(href);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function linkClass(standalone: boolean) {
  return standalone ? `${styles.link} ${styles.standalone}` : `${styles.link}`;
}
