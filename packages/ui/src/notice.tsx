import { Info, OctagonAlert, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import styles from './notice.module.css';

const icons = { error: OctagonAlert, warning: TriangleAlert, info: Info };

interface NoticeProps {
  kind: keyof typeof icons;
  title: string;
  /** For an error: whether anything was lost, and what to do. */
  children?: ReactNode;
  action?: ReactNode;
}

export function Notice({ kind, title, children, action }: NoticeProps) {
  const Icon = icons[kind];
  return (
    <div className={styles.notice} role={kind === 'error' ? 'alert' : 'status'}>
      <div className={`${styles.message} ${styles[kind]}`}>
        <Icon size={16} aria-hidden />
        <p className={styles.title}>{title}</p>
        {children && <div className={styles.detail}>{children}</div>}
      </div>
      {action}
    </div>
  );
}
