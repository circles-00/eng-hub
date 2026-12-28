import type { ReactNode } from 'react';
import styles from './action-bar.module.css';

interface ActionBarProps {
  label: string;
  /** What the actions are about, such as "4 selected". */
  status: ReactNode;
  /** Buttons, with the main one last. */
  children: ReactNode;
}

/** Stays at the bottom of the screen while the page scrolls. */
export function ActionBar({ label, status, children }: ActionBarProps) {
  return (
    <section className={styles.bar} aria-label={label}>
      <div className={styles.status} role="status">
        {status}
      </div>
      <div className={styles.actions}>{children}</div>
    </section>
  );
}
