import { listTicketsRoute, type TicketSummary } from '@eng/contracts';
import { Button, ButtonLink, EmptyState, List, ListRow, Notice, PageHeader, Panel } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { RefreshCw } from 'lucide-react';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import { useWorkspacePage } from '../shell/workspace';
import styles from './day.module.css';
import { TimerToggleButton } from './day-shell-context';
import { formatTracked } from './format-duration';

export function TicketsPage() {
  const workspace = useWorkspacePage('Tickets');
  const query = useQuery(hubQuery(listTicketsRoute, { params: { workspaceId: workspace.id } }));

  return (
    <>
      <PageHeader title="Tickets">
        <Button
          icon={RefreshCw}
          pending={query.isFetching && !query.isPending}
          onClick={() => query.refetch()}
        >
          Refresh
        </Button>
      </PageHeader>
      <Loaded query={query} label="Loading assigned tickets">
        {({ tickets, sources }) => {
          const failedSources = sources.filter((source) => source.problem !== null);
          if (sources.length === 0) {
            return (
              <Panel flush>
                <EmptyState
                  title="No Jira site connected"
                  action={
                    <ButtonLink
                      variant="main"
                      link={
                        <Link
                          to="/w/$workspaceId/connections"
                          params={{ workspaceId: workspace.id }}
                        />
                      }
                    >
                      Connect Jira
                    </ButtonLink>
                  }
                >
                  Connect a Jira Cloud site in Connections to see tickets assigned to you in{' '}
                  {workspace.name}.
                </EmptyState>
              </Panel>
            );
          }

          const groups = groupByStatus(tickets);

          return (
            <div className={styles.column}>
              {failedSources.map((source) => (
                <Notice
                  key={source.connectionId}
                  kind="error"
                  title={`${source.label} (${source.site}) could not be reached`}
                >
                  <p>{source.problem}</p>
                  <Button icon={RefreshCw} onClick={() => query.refetch()}>
                    Retry
                  </Button>
                </Notice>
              ))}
              {groups.length === 0 ? (
                <Panel flush>
                  <EmptyState
                    title={
                      failedSources.length === sources.length
                        ? 'Tickets could not be loaded'
                        : 'No assigned open tickets'
                    }
                    action={
                      <Button icon={RefreshCw} onClick={() => query.refetch()}>
                        Retry
                      </Button>
                    }
                  >
                    {failedSources.length === sources.length
                      ? 'Check the Jira connection error above and retry.'
                      : 'You have no open tickets assigned to you in Jira right now.'}
                  </EmptyState>
                </Panel>
              ) : (
                groups.map(([status, items]) => (
                  <Panel key={status} title={status} flush>
                    <List label={status}>
                      {items.map((ticket) => (
                        <ListRow
                          key={`${ticket.connectionId}-${ticket.key}`}
                          opener={
                            <Link
                              to="/w/$workspaceId/tickets/$ticketKey"
                              params={{ workspaceId: workspace.id, ticketKey: ticket.key }}
                            />
                          }
                          title={ticket.summary}
                          detail={
                            <>
                              <code className={styles.mono}>{ticket.key}</code>
                              {ticket.projectName
                                ? ` in ${ticket.projectName}`
                                : ` · ${ticket.site}`}
                              {ticket.priority ? ` · ${ticket.priority}` : ''}
                            </>
                          }
                          meta={
                            ticket.trackedSeconds > 0 ? (
                              <span className={styles.tabular}>
                                {formatTracked(ticket.trackedSeconds)}
                              </span>
                            ) : undefined
                          }
                          action={
                            <TimerToggleButton
                              ticketKey={ticket.key}
                              ticketSummary={ticket.summary}
                            />
                          }
                        />
                      ))}
                    </List>
                  </Panel>
                ))
              )}
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

function groupByStatus(tickets: TicketSummary[]): [string, TicketSummary[]][] {
  const groups = new Map<string, TicketSummary[]>();
  for (const ticket of tickets) {
    const existing = groups.get(ticket.status);
    if (existing) existing.push(ticket);
    else groups.set(ticket.status, [ticket]);
  }
  return [...groups.entries()];
}
