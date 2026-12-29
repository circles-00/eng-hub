import {
  type AllWorkspacesTodayItem,
  readAllWorkspacesTodayRoute,
  readTodayRoute,
} from '@eng/contracts';
import {
  Button,
  ButtonLink,
  ColourSwatch,
  EmptyState,
  List,
  ListPlaceholder,
  ListRow,
  Notice,
  PageHeader,
  Panel,
  StatusMark,
  Switch,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { RefreshCw, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentStateMark } from '../agents/agent-words';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import { formatAgo } from '../shared/format-time';
import { useWorkspacePage } from '../shell/workspace';
import styles from './day.module.css';
import { useDayShell } from './day-shell-context';
import { browserTimeZone, formatElapsed } from './format-duration';
import { JiraFailure } from './jira-failure';
import { useJiraTickets } from './jira-queries';
import { LogTimeButton } from './log-time-button';
import { NoteRow } from './note-row';
import { ticketLink } from './ticket-link';
import { TicketRow } from './ticket-row';

export function TodayPage() {
  const workspace = useWorkspacePage('Today');
  const timeZone = browserTimeZone();
  // DY-8: All workspaces Today view is strictly off by default and read-only.
  const [allWorkspaces, setAllWorkspaces] = useState(false);

  return (
    <>
      <PageHeader title="Today">
        <Switch
          label="All workspaces"
          checked={allWorkspaces}
          onChange={(event) => setAllWorkspaces(event.target.checked)}
        />
      </PageHeader>
      {allWorkspaces ? (
        <AllWorkspacesTodayView timeZone={timeZone} />
      ) : (
        <WorkspaceTodayView workspaceId={workspace.id} timeZone={timeZone} />
      )}
    </>
  );
}

function WorkspaceTodayView({ workspaceId, timeZone }: { workspaceId: string; timeZone: string }) {
  const { stopTimer, isBusy } = useDayShell();
  const [now, setNow] = useState(Date.now);
  const query = useQuery(
    hubQuery(readTodayRoute, {
      params: { workspaceId },
      query: { tz: timeZone },
    }),
  );

  const jira = useJiraTickets(workspaceId);
  const { inProgress, next } = sortTickets(jira);
  const isJiraKnown = Boolean(jira.connections.data) && jira.loading.length === 0;

  useEffect(() => {
    if (!query.data?.runningTimer) return;
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [query.data?.runningTimer]);

  return (
    <Loaded query={query} label="Loading Today">
      {(today) => {
        const needsYouCount =
          today.needsYou.agents.length +
          today.needsYou.questions.length +
          today.needsYou.followUpsDue.length +
          today.needsYou.blockers.length;
        const failedForges = today.forgeSources.filter((source) => source.problem !== null);

        const isClear =
          needsYouCount === 0 &&
          today.runningTimer === null &&
          inProgress.length === 0 &&
          today.reviewsAwaiting.length === 0 &&
          isJiraKnown &&
          jira.failed.length === 0;

        const needsYouIds = new Set([
          ...today.needsYou.followUpsDue.map((n) => n.id),
          ...today.needsYou.blockers.map((n) => n.id),
        ]);
        const otherOpenNotes = today.openNotes.filter((note) => !needsYouIds.has(note.id));

        return (
          <div className={styles.column}>
            {isClear ? (
              <Panel flush>
                <EmptyState
                  title="You are clear"
                  action={
                    next ? (
                      <div className={styles.inlineRow}>
                        <ButtonLink
                          variant="main"
                          link={<Link {...ticketLink(workspaceId, next.key, next.connectionId)} />}
                        >
                          Open {next.key}
                        </ButtonLink>
                        <LogTimeButton ticket={next} />
                      </div>
                    ) : jira.sites.length === 0 ? (
                      <ButtonLink
                        variant="main"
                        link={<Link to="/w/$workspaceId/connections" params={{ workspaceId }} />}
                      >
                        Connect Jira
                      </ButtonLink>
                    ) : undefined
                  }
                >
                  {next ? (
                    <>
                      Nothing needs you right now. Next assigned ticket:{' '}
                      <code className={styles.mono}>{next.key}</code> — {next.summary}.
                    </>
                  ) : (
                    'Nothing needs you right now. Use Quick add (⌘K) whenever a blocker, risk, or waiting-on item comes up.'
                  )}
                </EmptyState>
              </Panel>
            ) : (
              <Panel flush>
                {/* 1. What needs you now */}
                <section className={styles.group}>
                  <h2>
                    Needs you <span className={styles.groupCount}>{needsYouCount}</span>
                  </h2>
                  {needsYouCount === 0 ? (
                    <EmptyState title="You are clear">
                      No agents, questions, due follow-ups, or open blockers need you right now.
                    </EmptyState>
                  ) : (
                    <List label="Needs you">
                      {today.needsYou.agents.map((agent) => (
                        <ListRow
                          key={agent.id}
                          opener={
                            <Link
                              to="/w/$workspaceId/agents/$agentId"
                              params={{ workspaceId, agentId: agent.id }}
                            />
                          }
                          mark={<AgentStateMark state={agent.state} />}
                          title={agent.title}
                          detail={agent.why}
                        />
                      ))}
                      {today.needsYou.questions.map(({ id, askedBy, text }) => (
                        <ListRow
                          key={id}
                          opener={<Link to="/w/$workspaceId/agents" params={{ workspaceId }} />}
                          mark={<StatusMark kind="attention">Asks you</StatusMark>}
                          title={askedBy}
                          detail={text}
                        />
                      ))}
                      {today.needsYou.followUpsDue.map((note) => (
                        <NoteRow key={note.id} note={note} todayDate={today.date} />
                      ))}
                      {today.needsYou.blockers.map((note) => (
                        <NoteRow key={note.id} note={note} todayDate={today.date} />
                      ))}
                    </List>
                  )}
                </section>

                {/* 2. Running timer */}
                {today.runningTimer && (
                  <section className={styles.group}>
                    <h2>Running timer</h2>
                    <List label="Running timer">
                      <ListRow
                        opener={
                          <Link
                            {...ticketLink(
                              today.runningTimer.workspaceId,
                              today.runningTimer.ticketKey,
                              today.runningTimer.connectionId,
                            )}
                          />
                        }
                        mark={<StatusMark kind="progress">Running</StatusMark>}
                        title={today.runningTimer.ticketSummary ?? today.runningTimer.ticketKey}
                        detail={
                          <>
                            <code className={styles.mono}>{today.runningTimer.ticketKey}</code>
                            {today.runningTimer.workspaceId !== workspaceId
                              ? ` in ${today.runningTimer.workspaceName}`
                              : ''}
                          </>
                        }
                        meta={
                          <span className={styles.tabular}>
                            {formatElapsed(
                              Math.floor((now - Date.parse(today.runningTimer.startedAt)) / 1_000),
                            )}
                          </span>
                        }
                        action={
                          <Button
                            icon={Square}
                            disabled={isBusy}
                            aria-label={`Stop running timer on ${today.runningTimer.ticketKey}`}
                            onClick={stopTimer}
                          >
                            Stop timer
                          </Button>
                        }
                      />
                    </List>
                  </section>
                )}

                {/* 3. Tickets in progress */}
                <section className={styles.group}>
                  <h2>
                    Tickets in progress{' '}
                    {isJiraKnown && <span className={styles.groupCount}>{inProgress.length}</span>}
                  </h2>
                  {jira.failed.map((failure) => (
                    <div key={failure.connection.id} className={styles.groupNotice}>
                      <JiraFailure failure={failure} />
                    </div>
                  ))}
                  {inProgress.length > 0 && (
                    <List label="Tickets in progress">
                      {inProgress.map((ticket) => (
                        <TicketRow
                          key={`${ticket.connectionId}-${ticket.key}`}
                          workspaceId={workspaceId}
                          ticket={ticket}
                          showSite={jira.sites.length > 1}
                        />
                      ))}
                    </List>
                  )}
                  {jira.loading.map(({ connection, host }) => (
                    <ListPlaceholder
                      key={connection.id}
                      label={`Loading tickets from ${host}`}
                      rows={1}
                    />
                  ))}
                  {inProgress.length === 0 && isJiraKnown && jira.failed.length === 0 && (
                    <EmptyState
                      title="No tickets in progress"
                      action={
                        next && (
                          <ButtonLink
                            link={
                              <Link {...ticketLink(workspaceId, next.key, next.connectionId)} />
                            }
                          >
                            Open {next.key}
                          </ButtonLink>
                        )
                      }
                    >
                      {next
                        ? `Next assigned ticket: ${next.key}, ${next.summary}.`
                        : 'Assigned in-progress Jira tickets appear here.'}
                    </EmptyState>
                  )}
                </section>

                {/* 4. Changes awaiting review */}
                <section className={styles.group}>
                  <h2>
                    Changes awaiting review{' '}
                    <span className={styles.groupCount}>{today.reviewsAwaiting.length}</span>
                  </h2>
                  {failedForges.map((source) => (
                    <div key={source.connectionId} className={styles.groupNotice}>
                      <Notice kind="error" title={`${source.label} could not be refreshed`}>
                        <p>{source.problem}</p>
                        <Button icon={RefreshCw} onClick={() => query.refetch()}>
                          Retry
                        </Button>
                      </Notice>
                    </div>
                  ))}
                  {today.reviewsAwaiting.length === 0 ? (
                    <EmptyState title="No changes awaiting your review" />
                  ) : (
                    <List label="Changes awaiting review">
                      {today.reviewsAwaiting.map((review) => (
                        <ListRow
                          key={review.id}
                          opener={<a href={`/w/${workspaceId}/reviews/${review.id}`} />}
                          mark={
                            <StatusMark
                              kind={review.reviewState === 'updated' ? 'attention' : 'idle'}
                            >
                              {review.reviewState === 'updated' ? 'Updated' : 'New'}
                            </StatusMark>
                          }
                          title={review.title}
                          detail={`${review.repository} #${review.number}, by ${review.author}`}
                          meta={formatAgo(review.requestedAt ?? review.updatedAt)}
                        />
                      ))}
                    </List>
                  )}
                </section>
              </Panel>
            )}

            {otherOpenNotes.length > 0 && (
              <Panel title="Risks and upcoming follow-ups" flush>
                <List label="Risks and upcoming follow-ups">
                  {otherOpenNotes.map((note) => (
                    <NoteRow key={note.id} note={note} todayDate={today.date} />
                  ))}
                </List>
              </Panel>
            )}
          </div>
        );
      }}
    </Loaded>
  );
}

function sortTickets({ loaded }: Pick<ReturnType<typeof useJiraTickets>, 'loaded'>) {
  const tickets = loaded.flatMap(({ data }) => data.tickets);
  const toDo = tickets.filter(({ statusCategory }) => statusCategory === 'todo');
  return {
    inProgress: tickets.filter(({ statusCategory }) => statusCategory === 'in_progress'),
    next: toDo.find(({ inCurrentSprint }) => inCurrentSprint) ?? toDo[0],
  };
}

/** Strictly read-only overview showing ONLY counts and titles grouped by workspace (DY-8). */
function AllWorkspacesTodayView({ timeZone }: { timeZone: string }) {
  const query = useQuery(hubQuery(readAllWorkspacesTodayRoute, { query: { tz: timeZone } }));

  return (
    <div className={styles.column}>
      <Notice
        kind="info"
        title="Read-only overview across all workspaces. Open a workspace to take action."
      />
      <Loaded query={query} label="Loading all workspaces overview">
        {({ workspaces }) =>
          workspaces.length === 0 ? (
            <Panel flush>
              <EmptyState title="No active workspaces" />
            </Panel>
          ) : (
            <div className={styles.column}>
              {workspaces.map((item) => (
                <ReadOnlyWorkspacePanel key={item.workspaceId} item={item} />
              ))}
            </div>
          )
        }
      </Loaded>
    </div>
  );
}

function ReadOnlyWorkspacePanel({ item }: { item: AllWorkspacesTodayItem }) {
  const params = { workspaceId: item.workspaceId };
  const jira = useJiraTickets(item.workspaceId);
  const { inProgress } = sortTickets(jira);
  return (
    <Panel>
      <div className={styles.column}>
        <div className={styles.workspaceRowHeader}>
          <div className={styles.workspaceIdentity}>
            <ColourSwatch colour={item.workspaceColour} />
            <strong>{item.workspaceName}</strong>
            {item.counts.timerRunning && item.titles.timerTicket && (
              <StatusMark kind="progress">{`Timer: ${item.titles.timerTicket}`}</StatusMark>
            )}
          </div>
          <ButtonLink link={<Link to="/w/$workspaceId/today" params={params} />}>
            Open workspace
          </ButtonLink>
        </div>

        {item.problem && <Notice kind="error" title={item.problem} />}

        {!item.damaged && (
          <dl className={styles.facts}>
            <dt>Needs you ({item.counts.needsYou})</dt>
            <dd>
              {item.titles.needsYou.length === 0 ? (
                <span className={styles.muted}>None</span>
              ) : (
                <ul className={styles.readOnlyList}>
                  {item.titles.needsYou.map((title) => (
                    <li key={title}>{title}</li>
                  ))}
                </ul>
              )}
            </dd>
            <dt>In progress{jira.loading.length === 0 && ` (${inProgress.length})`}</dt>
            <dd>
              {inProgress.length > 0 && (
                <ul className={styles.readOnlyList}>
                  {inProgress.map(({ connectionId, key, summary }) => (
                    <li key={`${connectionId}-${key}`}>{`${key}: ${summary}`}</li>
                  ))}
                </ul>
              )}
              {jira.failed.map(({ connection, error }) => (
                <StatusMark key={connection.id} kind="failure">
                  {error.message}
                </StatusMark>
              ))}
              {jira.loading.length > 0 && <span className={styles.muted}>Asking Jira</span>}
              {inProgress.length + jira.failed.length + jira.loading.length === 0 && (
                <span className={styles.muted}>None</span>
              )}
            </dd>
            <dt>Awaiting review ({item.counts.reviewsAwaiting})</dt>
            <dd>
              {item.titles.reviewsAwaiting.length === 0 ? (
                <span className={styles.muted}>None</span>
              ) : (
                <ul className={styles.readOnlyList}>
                  {item.titles.reviewsAwaiting.map((title) => (
                    <li key={title}>{title}</li>
                  ))}
                </ul>
              )}
            </dd>
          </dl>
        )}
      </div>
    </Panel>
  );
}
