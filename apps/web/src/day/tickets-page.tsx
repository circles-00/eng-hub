import type { TicketSummary } from '@eng/contracts';
import {
  Button,
  ButtonLink,
  EmptyState,
  List,
  ListPlaceholder,
  Notice,
  PageHeader,
  Panel,
} from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { RefreshCw } from 'lucide-react';
import { Loaded } from '../hub/loaded';
import { useWorkspacePage } from '../shell/workspace';
import styles from './day.module.css';
import { JiraFailure } from './jira-failure';
import { useJiraTickets } from './jira-queries';
import { TicketRow } from './ticket-row';

export function TicketsPage() {
  const workspace = useWorkspacePage('Tickets');
  const { connections, sites, loaded, loading, failed } = useJiraTickets(workspace.id);
  const groups = groupByStatus(loaded.flatMap(({ data }) => data.tickets));

  return (
    <>
      <PageHeader title="Tickets">
        {sites.length > 0 && (
          <Button
            icon={RefreshCw}
            pending={loaded.some(({ isFetching }) => isFetching)}
            onClick={() => {
              for (const { refetch } of [...loaded, ...failed]) refetch();
            }}
          >
            Refresh
          </Button>
        )}
      </PageHeader>
      <Loaded query={connections} label="Loading assigned tickets">
        {() =>
          sites.length === 0 ? (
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
          ) : (
            <div className={styles.column}>
              {failed.map((failure) => (
                <JiraFailure key={failure.connection.id} failure={failure} />
              ))}
              {loaded
                .filter(({ data }) => !data.complete)
                .map(({ connection, host, data }) => (
                  <Notice
                    key={connection.id}
                    kind="info"
                    title={`Showing the ${data.tickets.length} most recently updated tickets from ${host}. There are more in Jira.`}
                  />
                ))}
              {groups.map(([status, items]) => (
                <Panel key={status} title={`${status} (${items.length})`} flush>
                  <List label={status}>
                    {items.map((ticket) => (
                      <TicketRow
                        key={`${ticket.connectionId}-${ticket.key}`}
                        workspaceId={workspace.id}
                        ticket={ticket}
                        showSite={sites.length > 1}
                      />
                    ))}
                  </List>
                </Panel>
              ))}
              {loading.map(({ connection, host }) => (
                <Panel key={connection.id} title={host} flush>
                  <ListPlaceholder label={`Loading tickets from ${host}`} rows={3} />
                </Panel>
              ))}
              {groups.length === 0 && loading.length === 0 && loaded.length > 0 && (
                <Panel flush>
                  <EmptyState title="No open tickets are assigned to you" />
                </Panel>
              )}
            </div>
          )
        }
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
