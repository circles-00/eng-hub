import {
  readTicketRecordRoute,
  resolveRedmineLinksRoute,
  type TicketDetail,
  type TicketTransition,
  transitionTicketRoute,
} from '@eng/contracts';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ExternalLink,
  List,
  ListPlaceholder,
  ListRow,
  PageHeader,
  Panel,
  Select,
  StatusMark,
} from '@eng/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { ArrowRight, Bot, Check, Compass, Pencil, Plus, Search } from 'lucide-react';
import { Fragment, useState } from 'react';
import { AgentStateMark } from '../agents/agent-words';
import { StartAgentDialog } from '../agents/start-agent-dialog';
import { HubError } from '../hub/call-hub';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { formatDayAndTime } from '../shared/format-time';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import styles from './day.module.css';
import { TimerToggleButton, useDayShell } from './day-shell-context';
import { browserTimeZone, formatTracked } from './format-duration';
import { JiraFailure } from './jira-failure';
import { ticketQuery, useTicket } from './jira-queries';
import { LogTimeButton } from './log-time-button';
import { NoteRow } from './note-row';
import { RedmineCreateIssueDialog } from './redmine-create-issue-dialog';
import { useRedmineConnections, useRedmineLinks } from './redmine-queries';
import { SafeText } from './safe-text';
import { ticketLink } from './ticket-link';
import { TimeEntryList } from './time-entry-list';

const from = '/w/$workspaceId/data/tickets/$ticketKey';

export function TicketPage() {
  const key = useParams({ from }).ticketKey.toUpperCase();
  const { site } = useSearch({ from });
  const workspace = useWorkspacePage(key);
  const { openQuickAdd } = useDayShell();
  const [startingMode, setStartingMode] = useState<'default' | 'plan' | null>(null);
  const [editTimeMode, setEditTimeMode] = useState(false);
  const [creatingRedmine, setCreatingRedmine] = useState(false);
  const { primary: redmine } = useRedmineConnections(workspace.id);
  const { byKey: redmineLinks } = useRedmineLinks(workspace.id);
  const redmineLink = redmineLinks.get(key);
  const resolveRedmine = useHubMutation(resolveRedmineLinksRoute);
  const { connections, sites, loaded, loading, failed } = useTicket(workspace.id, key, site);
  const [first, ...others] = loaded;
  // The same key on two sites is two tickets, and only the user knows which one is meant.
  const ticket = others.length === 0 ? first?.data : undefined;
  const isMissing = ({ error }: { error: Error }) =>
    error instanceof HubError && error.code === 'not_found';
  const query = useQuery(
    hubQuery(readTicketRecordRoute, {
      params: { workspaceId: workspace.id },
      query: { ticketKey: key, connectionId: site, tz: browserTimeZone() },
    }),
  );
  const connectionId = ticket?.connectionId ?? site;
  const summary = ticket?.summary ?? query.data?.summary ?? undefined;

  return (
    <>
      <PageHeader
        title={summary ?? key}
        detail={
          <span className={styles.inlineRow}>
            <code className={styles.mono}>{key}</code>
            {query.data?.projectName ? (
              <span>in {query.data.projectName}</span>
            ) : (
              ticket && <span>{ticket.site}</span>
            )}
            {ticket && <ExternalLink href={ticket.url}>Open in Jira</ExternalLink>}
            {redmineLink && (
              <ExternalLink href={redmineLink.issue.url}>
                Open in Redmine (#{redmineLink.issue.id})
              </ExternalLink>
            )}
            {redmine && !redmineLink && !workspace.archived && (
              <>
                <Button
                  variant="quiet"
                  icon={Search}
                  pending={resolveRedmine.isPending}
                  onClick={() =>
                    resolveRedmine.mutate({
                      params: { workspaceId: workspace.id, connectionId: redmine.id },
                      body: { ticketKeys: [key], refresh: true },
                    })
                  }
                >
                  Find in Redmine
                </Button>
                <Button variant="quiet" icon={Plus} onClick={() => setCreatingRedmine(true)}>
                  Create in Redmine
                </Button>
              </>
            )}
          </span>
        }
        back={{
          label: 'Back to tickets',
          link: <Link to="/w/$workspaceId/tickets" params={{ workspaceId: workspace.id }} />,
        }}
      >
        <TimerToggleButton ticketKey={key} ticketSummary={summary} connectionId={connectionId} />
        <LogTimeButton
          main
          ticket={{ key, summary: summary ?? null, connectionId: connectionId ?? null }}
        />
      </PageHeader>
      {failed
        .filter((failure) => !isMissing(failure))
        .map((failure) => (
          <JiraFailure key={failure.connection.id} failure={failure} />
        ))}
      {others.length > 0 && (
        <Panel title={`${key} is on ${loaded.length} sites`} flush>
          <List label="Sites with this ticket">
            {loaded.map(({ connection, host, data }) => (
              <ListRow
                key={connection.id}
                opener={<Link {...ticketLink(workspace.id, key, connection.id)} />}
                title={data.summary}
                detail={host}
                meta={data.status}
              />
            ))}
          </List>
        </Panel>
      )}
      <div className={styles.ticketLayout}>
        <div className={styles.column}>
          <Loaded query={query} label={`Loading ${key}`}>
            {(record) => (
              <>
                <Panel
                  title="Blockers, risks and waiting on"
                  flush
                  action={
                    !workspace.archived && (
                      <Button icon={Plus} onClick={() => openQuickAdd(key)}>
                        Add
                      </Button>
                    )
                  }
                >
                  {record.notes.length === 0 ? (
                    <EmptyState title="Nothing holding this ticket up" />
                  ) : (
                    <List label="Blockers, risks and waiting on">
                      {record.notes.map((note) => (
                        <NoteRow key={note.id} note={note} hideTicketLink />
                      ))}
                    </List>
                  )}
                </Panel>

                <Panel title="Linked changes" flush>
                  {record.linkedChanges.length === 0 ? (
                    <EmptyState title="No linked changes">
                      Open pull requests or merge requests mentioning {key} in their title or branch
                      appear here.
                    </EmptyState>
                  ) : (
                    <List label="Linked changes">
                      {record.linkedChanges.map((change) => (
                        <ListRow
                          key={change.id}
                          opener={<a href={`/w/${workspace.id}/reviews/${change.id}`} />}
                          title={change.title}
                          detail={
                            <>
                              <code className={styles.mono}>
                                {change.repository} #{change.number}
                              </code>{' '}
                              by {change.author}
                            </>
                          }
                          meta={<ChecksMark checks={change.checks} />}
                        />
                      ))}
                    </List>
                  )}
                </Panel>

                <Panel
                  title="Linked agents"
                  flush
                  action={
                    !workspace.archived && (
                      <div className={styles.inlineRow}>
                        <Button icon={Compass} onClick={() => setStartingMode('plan')}>
                          Analyse
                        </Button>
                        <Button icon={Bot} onClick={() => setStartingMode('default')}>
                          Start agent
                        </Button>
                      </div>
                    )
                  }
                >
                  {record.linkedAgents.length === 0 ? (
                    <EmptyState title="No agents on this ticket yet">
                      Agents started for {key} will appear here.
                    </EmptyState>
                  ) : (
                    <List label="Linked agents">
                      {record.linkedAgents.map((agent) => (
                        <ListRow
                          key={agent.id}
                          opener={
                            <Link
                              to="/w/$workspaceId/agents/$agentId"
                              params={{ workspaceId: workspace.id, agentId: agent.id }}
                            />
                          }
                          title={agent.title}
                          mark={<AgentStateMark state={agent.state} />}
                        />
                      ))}
                    </List>
                  )}
                </Panel>

                <Panel
                  title="Tracked time"
                  flush
                  action={
                    !workspace.archived &&
                    record.timeEntries.length > 0 && (
                      <Button
                        variant="quiet"
                        icon={editTimeMode ? Check : Pencil}
                        onClick={() => setEditTimeMode((current) => !current)}
                      >
                        {editTimeMode ? 'Done editing' : 'Edit'}
                      </Button>
                    )
                  }
                >
                  {record.timeEntries.length === 0 ? (
                    <EmptyState title="No time logged on this ticket yet" />
                  ) : (
                    <TimeEntryList
                      label="Tracked time"
                      entries={record.timeEntries}
                      hideTicket
                      editMode={editTimeMode}
                    />
                  )}
                </Panel>
              </>
            )}
          </Loaded>
          {loading.length > 0 && (
            <Panel title="Description" flush>
              <ListPlaceholder label={`Loading ${key} from Jira`} rows={2} />
            </Panel>
          )}
          {ticket && (
            <>
              <Panel title="Description">
                <SafeText text={ticket.description} empty="No description on this ticket." />
              </Panel>

              <Panel title={`Comments (${ticket.comments.length})`}>
                {ticket.comments.length === 0 ? (
                  <p className={styles.muted}>No comments on this ticket yet.</p>
                ) : (
                  <ul className={styles.commentList}>
                    {ticket.comments.map((comment) => (
                      <li key={comment.id} className={styles.commentItem}>
                        <div className={styles.commentHeader}>
                          <span className={styles.commentAuthor}>{comment.author}</span>
                          <time className={styles.commentTime} dateTime={comment.createdAt}>
                            {formatDayAndTime(comment.createdAt)}
                          </time>
                        </div>
                        <SafeText text={comment.body} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </>
          )}
          {connections.data && failed.length === sites.length && failed.every(isMissing) && (
            <Panel title="Description" flush>
              <EmptyState title={sites.length === 0 ? 'No Jira site connected' : 'Not in Jira'}>
                {sites.length === 0
                  ? 'Connect one in Connections to see the ticket itself.'
                  : `${key} does not exist on ${failed.map(({ host }) => host).join(' or ')}, or your account can’t see it.`}
              </EmptyState>
            </Panel>
          )}
        </div>

        <Panel title="Details">
          <div className={styles.column}>
            {ticket && <StatusControl ticket={ticket} />}
            <dl className={styles.facts}>
              <dt>Key</dt>
              <dd className={styles.mono}>{key}</dd>
              <dt>Tracked</dt>
              <dd className={styles.tabular}>{formatTracked(query.data?.trackedSeconds ?? 0)}</dd>
              {facts(query.data?.projectName, ticket).map(([name, value]) => (
                <Fragment key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </Fragment>
              ))}
            </dl>
          </div>
        </Panel>
      </div>
      {startingMode !== null && (
        <StartAgentDialog
          source={{ kind: 'ticket', ticketKey: key, connectionId: connectionId ?? null }}
          initialWorkMode={startingMode === 'plan' ? 'plan' : undefined}
          onClose={() => setStartingMode(null)}
        />
      )}
      {creatingRedmine && redmine && (
        <RedmineCreateIssueDialog
          workspaceId={workspace.id}
          connection={redmine}
          ticketKey={key}
          ticketSummary={summary ?? null}
          issueType={ticket?.issueType}
          onClose={() => setCreatingRedmine(false)}
        />
      )}
    </>
  );
}

function facts(projectName: string | null | undefined, ticket: TicketDetail | undefined) {
  const all = [
    ['Project', projectName],
    ['Priority', ticket?.priority],
    ['Type', ticket?.issueType],
    ['Assignee', ticket?.assignee],
    ['Jira site', ticket?.site],
  ] as const;
  return all.filter(([, value]) => value);
}

function StatusControl({ ticket }: { ticket: TicketDetail }) {
  const workspace = useWorkspace();
  const [chosen, setChosen] = useState<TicketTransition>();
  const queryClient = useQueryClient();
  const transition = useHubMutation(transitionTicketRoute, (moved) => {
    // Jira is read again too, which can take a while.
    queryClient.setQueryData(
      ticketQuery(workspace.id, ticket.connectionId, ticket.key).queryKey,
      (known) => known && { ...known, ...moved },
    );
    setChosen(undefined);
  });

  const currentValue = '__current__';
  const options = [
    { value: currentValue, label: ticket.status },
    ...ticket.transitions.map((item) => ({ value: item.id, label: item.toStatus })),
  ];

  function onSelect(value: string) {
    if (value === currentValue) return;
    const found = ticket.transitions.find((item) => item.id === value);
    if (found) {
      transition.reset();
      setChosen(found);
    }
  }

  return (
    <>
      <Select
        label="Status"
        options={options}
        value={currentValue}
        disabled={workspace.archived || ticket.transitions.length === 0}
        onChange={onSelect}
      />
      <ConfirmDialog
        title={`Move ${ticket.key} to ${chosen?.toStatus ?? ''}?`}
        open={chosen !== undefined}
        onOpenChange={(open) => {
          if (!open) setChosen(undefined);
        }}
        confirm={{ label: `Move to ${chosen?.toStatus ?? ''}`, icon: ArrowRight }}
        pending={transition.isPending}
        problem={transition.error?.message}
        onConfirm={() => {
          if (!chosen) return;
          transition.mutate({
            params: {
              workspaceId: workspace.id,
              jiraConnectionId: ticket.connectionId,
              ticketKey: ticket.key,
            },
            body: { transitionId: chosen.id },
          });
        }}
      >
        <p>
          This changes {ticket.key} from <strong>{ticket.status}</strong> to{' '}
          <strong>{chosen?.toStatus}</strong> in Jira on <strong>{ticket.site}</strong>. Watchers on
          Jira will be notified.
        </p>
      </ConfirmDialog>
    </>
  );
}

function ChecksMark({ checks }: { checks: 'passed' | 'failed' | 'running' | 'none' | 'unknown' }) {
  if (checks === 'passed') return <StatusMark kind="success">Checks passed</StatusMark>;
  if (checks === 'failed') return <StatusMark kind="failure">Checks failed</StatusMark>;
  if (checks === 'running') return <StatusMark kind="progress">Checks running</StatusMark>;
  return null;
}
