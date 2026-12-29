import { PageHeader } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useWorkspacePage } from '../shell/workspace';
import styles from './settings-layout.module.css';

export type SettingsSection = 'general' | 'agents' | 'reviews' | 'usage' | 'integrations';

interface SettingsLayoutProps {
  title: string;
  section: SettingsSection;
  action?: ReactNode;
  children: ReactNode;
}

export function SettingsLayout({ title, section, action, children }: SettingsLayoutProps) {
  const workspace = useWorkspacePage(title);
  const params = { workspaceId: workspace.id };

  return (
    <>
      <PageHeader title={title}>{action}</PageHeader>
      <nav className={styles.nav} aria-label="Settings sections">
        <Link
          to="/w/$workspaceId/settings"
          params={params}
          activeOptions={{ exact: true }}
          className={styles.link}
          aria-current={section === 'general' ? 'page' : undefined}
        >
          General
        </Link>
        <Link
          to="/w/$workspaceId/settings/agents"
          params={params}
          className={styles.link}
          aria-current={section === 'agents' ? 'page' : undefined}
        >
          Agent defaults
        </Link>
        <Link
          to="/w/$workspaceId/settings/reviews"
          params={params}
          className={styles.link}
          aria-current={section === 'reviews' ? 'page' : undefined}
        >
          AI reviews
        </Link>
        <Link
          to="/w/$workspaceId/settings/usage"
          params={params}
          className={styles.link}
          aria-current={section === 'usage' ? 'page' : undefined}
        >
          Tool usage
        </Link>
        <Link
          to="/w/$workspaceId/settings/integrations"
          params={params}
          className={styles.link}
          aria-current={section === 'integrations' ? 'page' : undefined}
        >
          Integrations
        </Link>
      </nav>
      {children}
    </>
  );
}
