import { ArrowLeft } from 'lucide-react';
import { Slot } from 'radix-ui';
import { cloneElement, type ReactNode, use } from 'react';
import type { Opener } from './opener';
import styles from './page-header.module.css';
import { ShellStatus } from './shell-status';

interface PageHeaderProps {
  title: string;
  detail?: ReactNode;
  back?: { label: string; link: Opener };
  /** The page's actions. */
  children?: ReactNode;
}

export function PageHeader({ title, detail, back, children }: PageHeaderProps) {
  const status = use(ShellStatus);
  return (
    <header className={styles.header}>
      {back && (
        <Slot.Root className={styles.back} aria-label={back.label}>
          {cloneElement(back.link, undefined, <ArrowLeft size={20} aria-hidden />)}
        </Slot.Root>
      )}
      <div className={styles.heading}>
        <h1 className={styles.title}>{title}</h1>
        {detail && <div className={styles.detail}>{detail}</div>}
      </div>
      {(status || children) && (
        <div className={styles.side}>
          {status && <div className={styles.status}>{status}</div>}
          {children}
        </div>
      )}
    </header>
  );
}
