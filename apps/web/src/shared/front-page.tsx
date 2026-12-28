import { applyWorkspaceColour, Panel } from '@eng/ui';
import { type ReactNode, useEffect } from 'react';
import { HubNotice } from '../hub/hub-notice';
import styles from './front-page.module.css';
import { usePageTitle } from './page-title';

/** A page outside any workspace, with one thing to do. */
export function FrontPage({ title, children }: { title: string; children: ReactNode }) {
  usePageTitle(title);
  useEffect(() => applyWorkspaceColour('cobalt'), []);
  return (
    <main className={styles.page}>
      <HubNotice />
      <h1 className={styles.title}>{title}</h1>
      <Panel>{children}</Panel>
    </main>
  );
}
