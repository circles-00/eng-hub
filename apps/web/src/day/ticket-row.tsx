import type { TicketSummary } from '@eng/contracts';
import { ListRow } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import styles from './day.module.css';
import { TimerToggleButton } from './day-shell-context';
import { formatTracked } from './format-duration';
import { ticketLink } from './ticket-link';

interface TicketRowProps {
  workspaceId: string;
  ticket: TicketSummary;
  /** With several sites, two tickets can have the same key. */
  showSite: boolean;
}

export function TicketRow({ workspaceId, ticket, showSite }: TicketRowProps) {
  const { key, summary, connectionId, projectName, site, priority, trackedSeconds } = ticket;
  return (
    <ListRow
      opener={<Link {...ticketLink(workspaceId, key, connectionId)} />}
      title={summary}
      detail={
        <>
          <code className={styles.mono}>{key}</code>
          {projectName && ` in ${projectName}`}
          {(showSite || !projectName) && ` · ${site}`}
          {priority ? ` · ${priority}` : ''}
        </>
      }
      meta={
        trackedSeconds > 0 ? (
          <span className={styles.tabular}>{formatTracked(trackedSeconds)}</span>
        ) : undefined
      }
      action={
        <TimerToggleButton ticketKey={key} ticketSummary={summary} connectionId={connectionId} />
      }
    />
  );
}
