import type { TicketSummary } from '@eng/contracts';
import { ListRow } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import styles from './day.module.css';
import { TimerToggleButton, useDayShell } from './day-shell-context';
import { entryElapsedSeconds, formatSpent, formatTracked } from './format-duration';
import { LogTimeButton } from './log-time-button';
import { ticketLink } from './ticket-link';

interface TicketRowProps {
  workspaceId: string;
  ticket: TicketSummary;
  /** With several sites, two tickets can have the same key. */
  showSite: boolean;
}

export function TicketRow({ workspaceId, ticket, showSite }: TicketRowProps) {
  const { tell } = useDayShell();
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
        <div className={styles.ticketActions}>
          <TimerToggleButton
            ticketKey={key}
            ticketSummary={summary}
            connectionId={connectionId}
            iconOnly
          />
          <LogTimeButton
            ticket={{ key, summary, connectionId }}
            onSaved={(entry) =>
              tell(
                `Logged ${formatTracked(entryElapsedSeconds(entry, 0))} on ${key} for ${formatSpent(entry.spent)}.`,
              )
            }
          />
        </div>
      }
    />
  );
}
