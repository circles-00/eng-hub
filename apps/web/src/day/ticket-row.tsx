import type { RedmineTicketLink, TicketSummary } from '@eng/contracts';
import { Button, ExternalLink, ListRow } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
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
  redmineLink?: RedmineTicketLink | undefined;
  canCreateInRedmine?: boolean;
  onCreateInRedmine?: ((ticket: TicketSummary) => void) | undefined;
}

export function TicketRow({
  workspaceId,
  ticket,
  showSite,
  redmineLink,
  canCreateInRedmine = false,
  onCreateInRedmine,
}: TicketRowProps) {
  const { tell } = useDayShell();
  const { key, summary, connectionId, projectName, site, priority, trackedSeconds, url } = ticket;
  return (
    <ListRow
      opener={<Link {...ticketLink(workspaceId, key, connectionId)} />}
      title={summary}
      detail={
        <span className={styles.entryDetail}>
          <span>
            <code className={styles.mono}>{key}</code>
            {projectName && ` in ${projectName}`}
            {(showSite || !projectName) && ` · ${site}`}
            {priority ? ` · ${priority}` : ''}
          </span>
          <ExternalLink href={url}>Jira</ExternalLink>
          {redmineLink && (
            <ExternalLink href={redmineLink.issue.url}>
              Redmine #{redmineLink.issue.id}
            </ExternalLink>
          )}
        </span>
      }
      meta={
        trackedSeconds > 0 ? (
          <span className={styles.tabular}>{formatTracked(trackedSeconds)}</span>
        ) : undefined
      }
      action={
        <div className={styles.ticketActions}>
          {canCreateInRedmine && !redmineLink && onCreateInRedmine && (
            <Button
              variant="quiet"
              icon={Plus}
              aria-label={`Create ${key} in Redmine`}
              onClick={() => onCreateInRedmine(ticket)}
            >
              Redmine
            </Button>
          )}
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
