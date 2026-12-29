import { applyWorkspaceColour, Panel } from '@eng/ui';
import { type ReactNode, useEffect } from 'react';
import { HubNotice } from '../hub/hub-notice';
import styles from './front-page.module.css';
import { usePageTitle } from './page-title';

/** A page outside any workspace, with one thing to do. */
export function FrontPage({
  title,
  delayed = false,
  children,
}: {
  title: string;
  /** Hides the page briefly so a fast load never flashes an empty panel. */
  delayed?: boolean;
  children: ReactNode;
}) {
  usePageTitle(title);
  useEffect(() => {
    if (!delayed) applyWorkspaceColour('cobalt');
  }, [delayed]);
  return (
    <main className={delayed ? `${styles.page} ${styles.delayed}` : styles.page}>
      <HubNotice />
      <h1 className={styles.title}>{title}</h1>
      <Panel>{children}</Panel>
    </main>
  );
}
