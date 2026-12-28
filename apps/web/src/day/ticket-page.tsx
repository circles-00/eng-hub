import {
  readTicketRoute,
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
  ListRow,
  PageHeader,
  Panel,
  Select,
  StatusMark,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { ArrowRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { formatDayAndTime } from '../shared/format-time';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import styles from './day.module.css';
import { TimerToggleButton, useDayShell } from './day-shell-context';
import { entryElapsedSeconds, formatTimeRange, formatTracked } from './format-duration';
import { NoteRow } from './note-row';
import { SafeText } from './safe-text';

export function TicketPage() {
  const { ticketKey } = useParams({ from: '/w/$workspaceId/data/tickets/$ticketKey' });
  const workspace = useWorkspacePage(ticketKey.toUpperCase());
  const { openQuickAdd } = useDayShell();
  const query = useQuery(
    hubQuery(readTicketRoute, {
      params: { workspaceId: workspace.id, ticketKey: ticketKey.toUpperCase() },
    }),
  );

  const back = {
    label: 'Back to tickets',
    link: <Link to="/w/$workspaceId/tickets" params={{ workspaceId: workspace.id }} />,
  };

  return (
    <Loaded query={query} label={`Loading ${ticketKey}`}>
      {(ticket) => (
        <>
          <PageHeader
            title={ticket.summary}
            detail={
              <span className={styles.inlineRow}>
                <code className={styles.mono}>{ticket.key}</code>
                <span>{ticket.projectName ? `in ${ticket.projectName}` : ticket.site}</span>
                <ExternalLink href={ticket.url}>Open in Jira</ExternalLink>
              </span>
            }
            back={back}
          >
            <TimerToggleButton ticketKey={ticket.key} ticketSummary={ticket.summary} main />
          </PageHeader>

          <div className={styles.ticketLayout}>
            <div className={styles.column}>
              <Panel
                title="Blockers, risks and waiting on"
                flush
                action={
                  !workspace.archived && (
                    <Button icon={Plus} onClick={() => openQuickAdd(ticket.key)}>
                      Add
                    </Button>
                  )
                }
              >
                {ticket.notes.length === 0 ? (
                  <EmptyState title="Nothing holding this ticket up" />
                ) : (
                  <List label="Blockers, risks and waiting on">
                    {ticket.notes.map((note) => (
                      <NoteRow key={note.id} note={note} hideTicketLink />
                    ))}
                  </List>
                )}
              </Panel>

              <Panel title="Description">
                <SafeText text={ticket.description} empty="No description on this ticket." />
              </Panel>

              <Panel title="Linked changes" flush>
                {ticket.linkedChanges.length === 0 ? (
                  <EmptyState title="No linked changes">
                    Open pull requests or merge requests mentioning {ticket.key} in their title or
                    branch appear here.
                  </EmptyState>
                ) : (
                  <List label="Linked changes">
                    {ticket.linkedChanges.map((change) => (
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

              <Panel title="Linked agents" flush>
                {ticket.linkedAgents.length === 0 ? (
                  <EmptyState title="No agents on this ticket yet">
                    Claude agents started for {ticket.key} will appear here.
                  </EmptyState>
                ) : (
                  <List label="Linked agents">
                    {ticket.linkedAgents.map((agent) => (
                      <ListRow key={agent.id} title={agent.title} meta={agent.state} />
                    ))}
                  </List>
                )}
              </Panel>

              <Panel
                title="Tracked time"
                flush
                action={
                  <Link
                    to="/w/$workspaceId/time"
                    params={{ workspaceId: workspace.id }}
                    className={styles.plainLink}
                  >
                    Manage time
                  </Link>
                }
              >
                {ticket.timeEntries.length === 0 ? (
                  <EmptyState title="No time tracked on this ticket yet" />
                ) : (
                  <List label="Tracked time">
                    {ticket.timeEntries.map((entry) => (
                      <ListRow
                        key={entry.id}
                        title={entry.comment || 'Tracked work'}
                        detail={formatTimeRange(entry.startedAt, entry.endedAt)}
                        meta={
                          <span className={styles.inlineRow}>
                            <span className={styles.tabular}>
                              {formatTracked(entryElapsedSeconds(entry, Date.now()))}
                            </span>
                            <SyncMark status={entry.syncStatus} running={entry.endedAt === null} />
                          </span>
                        }
                      />
                    ))}
                  </List>
                )}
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
            </div>

            <Panel title="Details">
              <div className={styles.column}>
                <StatusControl ticket={ticket} />
                <dl className={styles.facts}>
                  <dt>Key</dt>
                  <dd className={styles.mono}>{ticket.key}</dd>
                  <dt>Tracked</dt>
                  <dd className={styles.tabular}>{formatTracked(ticket.trackedSeconds)}</dd>
                  {ticket.projectName && (
                    <>
                      <dt>Project</dt>
                      <dd>{ticket.projectName}</dd>
                    </>
                  )}
                  {ticket.priority && (
                    <>
                      <dt>Priority</dt>
                      <dd>{ticket.priority}</dd>
                    </>
                  )}
                  {ticket.issueType && (
                    <>
                      <dt>Type</dt>
                      <dd>{ticket.issueType}</dd>
                    </>
                  )}
                  {ticket.assignee && (
                    <>
                      <dt>Assignee</dt>
                      <dd>{ticket.assignee}</dd>
                    </>
                  )}
                  <dt>Jira site</dt>
                  <dd>{ticket.site}</dd>
                </dl>
              </div>
            </Panel>
          </div>
        </>
      )}
    </Loaded>
  );
}

function StatusControl({ ticket }: { ticket: TicketDetail }) {
  const workspace = useWorkspace();
  const [chosen, setChosen] = useState<TicketTransition>();
  const transition = useHubMutation(transitionTicketRoute, () => setChosen(undefined));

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
            params: { workspaceId: workspace.id, ticketKey: ticket.key },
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

function SyncMark({
  status,
  running,
}: {
  status: 'unsent' | 'synced' | 'modified';
  running: boolean;
}) {
  if (running) return <StatusMark kind="progress">Running</StatusMark>;
  if (status === 'synced') return <StatusMark kind="success">Sent to Jira</StatusMark>;
  if (status === 'modified') return <StatusMark kind="attention">Edited since sync</StatusMark>;
  return <StatusMark kind="idle">Not sent</StatusMark>;
}
