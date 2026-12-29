import { type ListedTicket, resolveRedmineLinksRoute, type TicketSummary } from '@eng/contracts';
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
import { Link2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { useHubMutation } from '../hub/queries';
import { useWorkspacePage } from '../shell/workspace';
import styles from './day.module.css';
import { JiraFailure } from './jira-failure';
import { useJiraTickets, useRefreshTickets } from './jira-queries';
import { RedmineCreateIssueDialog } from './redmine-create-issue-dialog';
import { useRedmineConnections, useRedmineLinks } from './redmine-queries';
import { orderStatuses, statusId } from './status-order';
import { describeWithoutSprints, TicketFilterBar } from './ticket-filter-bar';
import {
  filterTickets,
  noFilters,
  projectsWithoutSprints,
  useTicketFilters,
} from './ticket-filters';
import { TicketRow } from './ticket-row';

export function TicketsPage() {
  const workspace = useWorkspacePage('Tickets');
  const { connections, sites, loaded, loading, failed } = useJiraTickets(workspace.id);
  const refresh = useRefreshTickets(workspace.id);
  const { primary: redmine } = useRedmineConnections(workspace.id);
  const { byKey: redmineLinks } = useRedmineLinks(workspace.id);
  const resolveRedmine = useHubMutation(resolveRedmineLinksRoute);
  const [creatingFor, setCreatingFor] = useState<TicketSummary>();
  const allLoadedKeys = loaded.flatMap(({ data }) => data.tickets.map((t) => t.key));

  return (
    <>
      <PageHeader title="Tickets">
        {redmine && allLoadedKeys.length > 0 && !workspace.archived && (
          <Button
            icon={Link2}
            pending={resolveRedmine.isPending}
            onClick={() =>
              resolveRedmine.mutate({
                params: { workspaceId: workspace.id, connectionId: redmine.id },
                body: { ticketKeys: allLoadedKeys.slice(0, 100), refresh: true },
              })
            }
          >
            Match Redmine
          </Button>
        )}
        {sites.length > 0 && (
          <Button
            icon={RefreshCw}
            pending={loaded.some(({ isFetching }) => isFetching)}
            onClick={() => refresh(sites)}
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
              <TicketGroups
                key={workspace.id}
                workspaceId={workspace.id}
                loaded={loaded}
                isLoading={loading.length > 0}
                showSite={sites.length > 1}
                redmineLinks={redmineLinks}
                canCreateInRedmine={Boolean(redmine && !workspace.archived)}
                onCreateInRedmine={setCreatingFor}
              />
              {loading.map(({ connection, host }) => (
                <Panel key={connection.id} title={host} flush>
                  <ListPlaceholder label={`Loading tickets from ${host}`} rows={3} />
                </Panel>
              ))}
            </div>
          )
        }
      </Loaded>
      {creatingFor && redmine && (
        <RedmineCreateIssueDialog
          workspaceId={workspace.id}
          connection={redmine}
          ticketKey={creatingFor.key}
          ticketSummary={creatingFor.summary}
          issueType={creatingFor.issueType}
          onClose={() => setCreatingFor(undefined)}
        />
      )}
    </>
  );
}

type SiteTickets = ReturnType<typeof useJiraTickets>['loaded'][number];

function TicketGroups({
  workspaceId,
  loaded,
  isLoading,
  showSite,
  redmineLinks,
  canCreateInRedmine,
  onCreateInRedmine,
}: {
  workspaceId: string;
  loaded: readonly SiteTickets[];
  isLoading: boolean;
  showSite: boolean;
  redmineLinks: ReturnType<typeof useRedmineLinks>['byKey'];
  canCreateInRedmine: boolean;
  onCreateInRedmine: (ticket: TicketSummary) => void;
}) {
  const { filters, change } = useTicketFilters(workspaceId);
  const tickets = loaded.flatMap(({ data }) => data.tickets);
  const workflows = loaded.flatMap(({ data }) => data.workflows);
  if (tickets.length === 0) {
    return (
      !isLoading && (
        <Panel flush>
          <EmptyState title="No open tickets are assigned to you" />
        </Panel>
      )
    );
  }

  const unknownSprints = loaded.filter(({ data }) => !data.sprintsRead);
  const shown = filterTickets(
    tickets,
    filters,
    ({ connectionId }) => !unknownSprints.some(({ connection }) => connection.id === connectionId),
  );
  const order = orderStatuses(
    workflows,
    tickets.map(({ status, statusCategory }) => ({ name: status, category: statusCategory })),
  );
  const inOrder = (items: readonly ListedTicket[]) =>
    order.flatMap((id) => {
      const group = items.filter(({ status }) => statusId(status) === id);
      return group[0] ? [{ id, name: group[0].status, tickets: group }] : [];
    });
  const projects = [
    ...new Map(tickets.map(({ projectKey, projectName }) => [projectKey, projectName])),
  ].sort(([a], [b]) => (a < b ? -1 : 1));
  const inAnySprint = filterTickets(tickets, { ...filters, sprint: false }, () => true);
  const withoutSprints = projectsWithoutSprints(
    loaded.map(({ data }) => data),
    inAnySprint.filter((ticket) => !shown.includes(ticket)),
  );
  const showAll = () => change(noFilters);

  return (
    <>
      <TicketFilterBar
        filters={filters}
        onChange={change}
        onClear={showAll}
        statuses={inOrder(tickets).map(({ id, name }) => ({ value: id, label: name }))}
        projects={projects.map(([key, name]) => ({
          value: key,
          label: name ? `${key}, ${name}` : key,
        }))}
        shown={shown.length}
        total={tickets.length}
        withoutSprints={shown.length > 0 ? withoutSprints : []}
      />
      {filters.sprint &&
        unknownSprints.map(({ connection, host }) => (
          <Notice
            key={connection.id}
            kind="info"
            title={`Jira didn’t say which tickets on ${host} are in the current sprint, so they all show.`}
          />
        ))}
      {inOrder(shown).map((group) => (
        <Panel key={group.id} title={`${group.name} (${group.tickets.length})`} flush>
          <List label={group.name}>
            {group.tickets.map((ticket) => (
              <TicketRow
                key={`${ticket.connectionId}-${ticket.key}`}
                workspaceId={workspaceId}
                ticket={ticket}
                showSite={showSite}
                redmineLink={redmineLinks.get(ticket.key.toUpperCase())}
                canCreateInRedmine={canCreateInRedmine}
                onCreateInRedmine={onCreateInRedmine}
              />
            ))}
          </List>
        </Panel>
      ))}
      {shown.length === 0 && !isLoading && (
        <Panel flush>
          {inAnySprint.length > 0 ? (
            <EmptyState
              title="None of these tickets are in a current sprint"
              action={
                <Button variant="main" onClick={() => change({ sprint: false })}>
                  {countedShow(inAnySprint.length)}
                </Button>
              }
            >
              {withoutSprints.length > 0 && `${describeWithoutSprints(withoutSprints)}.`}
            </EmptyState>
          ) : (
            <EmptyState
              title="No tickets match these filters"
              action={
                <Button variant="main" onClick={showAll}>
                  {countedShow(tickets.length)}
                </Button>
              }
            />
          )}
        </Panel>
      )}
    </>
  );
}

const countedShow = (count: number) => (count === 1 ? 'Show 1 ticket' : `Show ${count} tickets`);
