import type { ReactNode } from 'react';
import styles from './panel.module.css';

interface PanelProps {
  title?: string;
  action?: ReactNode;
  /** The content reaches the edges, as a `List` does. */
  flush?: boolean;
  children: ReactNode;
}

/** Holds one group of content. Everything below the page header is in one, and they never nest. */
export function Panel({ title, action, flush = false, children }: PanelProps) {
  return (
    <section className={styles.panel}>
      {title && (
        <div className={styles.header}>
          <h2 className={styles.title}>{title}</h2>
          {action}
        </div>
      )}
      {flush ? children : <div className={styles.body}>{children}</div>}
    </section>
  );
}
