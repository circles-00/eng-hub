import type { CSSProperties, ReactNode } from 'react';
import styles from './placeholder.module.css';
import hidden from './styles/hidden.module.css';

/** Holds the place of something while it loads. `label` says what, for screen readers. */
export function Placeholder({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="status">
      <span className={hidden.hidden}>{label}</span>
      <div className={styles.placeholder} aria-hidden>
        {children}
      </div>
    </div>
  );
}

/** Stands for one line of text, and is as tall as that. */
export function PlaceholderBar({ width }: { width: NonNullable<CSSProperties['width']> }) {
  return <span className={styles.bar} style={{ width }} />;
}
