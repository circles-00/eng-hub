import {
  type AgentSource,
  type AgentWorkMode,
  type AllWorkspacesTodayItem,
  agentTools,
  listChangesRoute,
  readAllWorkspacesTodayRoute,
  readTodayRoute,
  syncCalendarsRoute,
  type TodayCalendarEvent,
  type TodayMyChangeItem,
} from '@eng/contracts';
import {
  Button,
  ButtonLink,
  ColourSwatch,
  EmptyState,
  ExternalLink,
  List,
  ListPlaceholder,
  ListRow,
  Notice,
  PageHeader,
  Panel,
  StatusMark,
  Switch,
  Link as TextLink,
} from '@eng/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Bot, Compass, GitMerge, Plus, RefreshCw, Square, Video } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentStateMark } from '../agents/agent-words';
import { StartAgentDialog } from '../agents/start-agent-dialog';
import { callHub } from '../hub/call-hub';
import { Loaded } from '../hub/loaded';
import { hubQuery, slowMs, useHubMutation } from '../hub/queries';
import { formatAgo } from '../shared/format-time';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import styles from './day.module.css';
import { TimerToggleButton, useDayShell } from './day-shell-context';
import { browserTimeZone, formatElapsed, formatTracked } from './format-duration';
import { JiraFailure } from './jira-failure';
import { useJiraTickets } from './jira-queries';
import { LogTimeButton } from './log-time-button';
import { NoteRow } from './note-row';
import { ticketLink } from './ticket-link';

export function TodayPage() {
  const workspace = useWorkspacePage('Today');
  const timeZone = browserTimeZone();
  // DY-8: All workspaces Today view is strictly off by default and read-only.
  const [allWorkspaces, setAllWorkspaces] = useState(false);

  return allWorkspaces ? (
    <>
      <PageHeader title="Today">
        <Switch
          label="All workspaces"
          checked={allWorkspaces}
          onChange={(event) => setAllWorkspaces(event.target.checked)}
        />
      </PageHeader>
      <AllWorkspacesTodayView timeZone={timeZone} />
    </>
  ) : (
    <WorkspaceTodayView
      workspaceId={workspace.id}
      timeZone={timeZone}
      allWorkspaces={allWorkspaces}
      onToggleAllWorkspaces={setAllWorkspaces}
    />
  );
}

interface PendingAgentStart {
  source: AgentSource;
  workMode?: AgentWorkMode | undefined;
}

function WorkspaceTodayView({
  workspaceId,
  timeZone,
  allWorkspaces,
  onToggleAllWorkspaces,
}: {
  workspaceId: string;
  timeZone: string;
  allWorkspaces: boolean;
  onToggleAllWorkspaces: (next: boolean) => void;
}) {
  const workspace = useWorkspace();
  const queryClient = useQueryClient();
  const { stopTimer, isBusy, openQuickAdd } = useDayShell();
  const [now, setNow] = useState(Date.now);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [startingAgent, setStartingAgent] = useState<PendingAgentStart | null>(null);
  const syncCalendars = useHubMutation(syncCalendarsRoute);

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
    const id = setInterval(() => setNow(Date.now()), query.data?.runningTimer ? 1_000 : 30_000);
    return () => clearInterval(id);
  }, [query.data?.runningTimer]);

  async function handleRefreshEverything() {
    setRefreshingAll(true);
    try {
      await Promise.allSettled([
        callHub(
          listChangesRoute,
          { params: { workspaceId }, query: { list: 'to_review' } },
          undefined,
          slowMs,
        ),
        callHub(
          listChangesRoute,
          { params: { workspaceId }, query: { list: 'mine' } },
          undefined,
          slowMs,
        ),
        ...(query.data && query.data.schedule.calendarsCount > 0 && !workspace.archived
          ? [callHub(syncCalendarsRoute, { params: { workspaceId }, body: {} }, undefined, slowMs)]
          : []),
      ]);
      await Promise.allSettled([
        query.refetch(),
        queryClient.invalidateQueries({ queryKey: [`/api/w/${workspaceId}/jira/`] }),
      ]);
    } finally {
      setRefreshingAll(false);
    }
  }

  const todayData = query.data;
  const formattedDay = todayData ? formatReadableDay(todayData.date) : null;

  return (
    <>
      <PageHeader
        title="Today"
        detail={
          todayData && (
            <span className={styles.headerMeta}>
              {formattedDay && <span>{formattedDay}</span>}
              <TextLink>
                <Link to="/w/$workspaceId/time" params={{ workspaceId }}>
                  {formatTracked(todayData.todayLoggedSeconds)} logged today
                </Link>
              </TextLink>
              {todayData.activeAgents.length > 0 && (
                <TextLink>
                  <Link to="/w/$workspaceId/agents" params={{ workspaceId }}>
                    {todayData.activeAgents.length} agent
                    {todayData.activeAgents.length === 1 ? '' : 's'} working
                  </Link>
                </TextLink>
              )}
              {todayData.schedule.calendarsCount === 0 && !workspace.archived && (
                <TextLink>
                  <Link to="/w/$workspaceId/settings/integrations" params={{ workspaceId }}>
                    Connect Outlook or calendar
                  </Link>
                </TextLink>
              )}
            </span>
          )
        }
      >
        <Button
          icon={RefreshCw}
          pending={refreshingAll}
          onClick={() => void handleRefreshEverything()}
        >
          Refresh
        </Button>
        <Switch
          label="All workspaces"
          checked={allWorkspaces}
          onChange={(event) => onToggleAllWorkspaces(event.target.checked)}
        />
      </PageHeader>

      <Loaded query={query} label="Loading Today">
        {(today) => {
          const needsYouCount =
            today.needsYou.agents.length +
            today.needsYou.questions.length +
            today.needsYou.followUpsDue.length +
            today.needsYou.blockers.length;
          const failedForges = today.forgeSources.filter((source) => source.problem !== null);

          // PRs authored by the user that have reviewer comments, requested changes, conflicts, failed checks, or findings.
          const urgentMyChanges = today.myChangesActivity.filter((item) =>
            item.attention.some(
              (kind) =>
                kind === 'changes_requested' ||
                kind === 'new_comments' ||
                kind === 'conflicts' ||
                kind === 'checks_failed' ||
                kind === 'ai_findings',
            ),
          );
          const readyMyChanges = today.myChangesActivity.filter(
            (item) =>
              item.attention.includes('ready') &&
              !urgentMyChanges.some((urgent) => urgent.id === item.id),
          );

          const isClear =
            needsYouCount === 0 &&
            urgentMyChanges.length === 0 &&
            today.schedule.events.length === 0 &&
            today.runningTimer === null &&
            today.activeAgents.length === 0 &&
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
              {/* Running timer sits prominently at the very top whenever active */}
              {today.runningTimer && (
                <Panel title="Running timer" flush>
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
                </Panel>
              )}

              {/* Connected Outlook / Google / iCal Schedule */}
              {today.schedule.calendarsCount > 0 && (
                <Panel
                  title={`Today’s schedule${today.schedule.events.length > 0 ? ` (${today.schedule.events.length})` : ''}`}
                  flush
                  action={
                    <div className={styles.inlineRow}>
                      {!workspace.archived && (
                        <Button
                          variant="quiet"
                          icon={RefreshCw}
                          pending={syncCalendars.isPending}
                          onClick={() =>
                            syncCalendars.mutate(
                              { params: { workspaceId }, body: {} },
                              { onSuccess: () => void query.refetch() },
                            )
                          }
                        >
                          Sync
                        </Button>
                      )}
                      <ButtonLink
                        variant="quiet"
                        link={
                          <Link
                            to="/w/$workspaceId/settings/integrations"
                            params={{ workspaceId }}
                          />
                        }
                      >
                        Calendars
                      </ButtonLink>
                    </div>
                  }
                >
                  {today.schedule.syncProblem && (
                    <div className={styles.groupNotice}>
                      <Notice kind="warning" title={today.schedule.syncProblem} />
                    </div>
                  )}
                  {today.schedule.events.length === 0 ? (
                    <EmptyState title="No meetings scheduled for today">
                      Your connected calendar{today.schedule.calendarsCount === 1 ? ' is' : 's are'}{' '}
                      clear for the rest of today.
                    </EmptyState>
                  ) : (
                    <List label="Today's schedule">
                      {today.schedule.events.map((event) => (
                        <ScheduleEventRow
                          key={event.id}
                          event={event}
                          nowMs={now}
                          timeZone={timeZone}
                        />
                      ))}
                    </List>
                  )}
                </Panel>
              )}

              {isClear ? (
                <Panel flush>
                  <EmptyState
                    title="You are clear"
                    action={
                      next ? (
                        <div className={styles.inlineRow}>
                          <ButtonLink
                            variant="main"
                            link={
                              <Link {...ticketLink(workspaceId, next.key, next.connectionId)} />
                            }
                          >
                            Open {next.key}
                          </ButtonLink>
                          {!workspace.archived && (
                            <>
                              <Button
                                icon={Compass}
                                onClick={() =>
                                  setStartingAgent({
                                    source: {
                                      kind: 'ticket',
                                      ticketKey: next.key,
                                      connectionId: next.connectionId,
                                    },
                                    workMode: 'plan',
                                  })
                                }
                              >
                                Analyse {next.key}
                              </Button>
                              <Button
                                icon={Bot}
                                onClick={() =>
                                  setStartingAgent({
                                    source: {
                                      kind: 'ticket',
                                      ticketKey: next.key,
                                      connectionId: next.connectionId,
                                    },
                                  })
                                }
                              >
                                Start agent
                              </Button>
                            </>
                          )}
                          <LogTimeButton ticket={next} />
                        </div>
                      ) : jira.sites.length === 0 ? (
                        <div className={styles.inlineRow}>
                          <ButtonLink
                            variant="main"
                            link={
                              <Link to="/w/$workspaceId/connections" params={{ workspaceId }} />
                            }
                          >
                            Connect Jira
                          </ButtonLink>
                          <ButtonLink
                            link={
                              <Link
                                to="/w/$workspaceId/settings/integrations"
                                params={{ workspaceId }}
                              />
                            }
                          >
                            Connect calendar
                          </ButtonLink>
                        </div>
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
                  {/* 1. What needs you now (Agents waiting/done, due follow-ups, open blockers) */}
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
                            action={
                              <ButtonLink
                                link={
                                  <Link
                                    to="/w/$workspaceId/agents/$agentId"
                                    params={{ workspaceId, agentId: agent.id }}
                                  />
                                }
                              >
                                Open agent
                              </ButtonLink>
                            }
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

                  {/* 2. Your PRs/MRs with requested changes, reviewer comments, conflicts, or failed checks */}
                  {(urgentMyChanges.length > 0 || readyMyChanges.length > 0) && (
                    <section className={styles.group}>
                      <h2>
                        Your changes &amp; reviewer feedback{' '}
                        <span className={styles.groupCount}>
                          {urgentMyChanges.length > 0
                            ? urgentMyChanges.length
                            : readyMyChanges.length}
                        </span>
                      </h2>
                      <List label="Your changes needing attention">
                        {[...urgentMyChanges, ...readyMyChanges].map((item) => (
                          <MyChangeActivityRow
                            key={item.id}
                            workspaceId={workspaceId}
                            archived={workspace.archived}
                            item={item}
                            onFixConflicts={(changeId) =>
                              setStartingAgent({ source: { kind: 'conflicts', changeId } })
                            }
                          />
                        ))}
                      </List>
                    </section>
                  )}

                  {/* 3. Tickets in progress */}
                  <section className={styles.group}>
                    <h2>
                      Tickets in progress{' '}
                      {isJiraKnown && (
                        <span className={styles.groupCount}>{inProgress.length}</span>
                      )}
                    </h2>
                    {jira.failed.map((failure) => (
                      <div key={failure.connection.id} className={styles.groupNotice}>
                        <JiraFailure failure={failure} />
                      </div>
                    ))}
                    {inProgress.length > 0 && (
                      <List label="Tickets in progress">
                        {inProgress.map((ticket) => (
                          <ListRow
                            key={`${ticket.connectionId}-${ticket.key}`}
                            opener={
                              <Link {...ticketLink(workspaceId, ticket.key, ticket.connectionId)} />
                            }
                            title={ticket.summary}
                            detail={
                              <span className={styles.inlineRow}>
                                <code className={styles.mono}>{ticket.key}</code>
                                <span>{ticket.status}</span>
                                {jira.sites.length > 1 && <span>{ticket.site}</span>}
                                {ticket.trackedSeconds > 0 && (
                                  <span className={styles.tabular}>
                                    {formatTracked(ticket.trackedSeconds)}
                                  </span>
                                )}
                              </span>
                            }
                            action={
                              <div className={styles.ticketActions}>
                                {!workspace.archived && (
                                  <>
                                    <Button
                                      variant="quiet"
                                      icon={Compass}
                                      onClick={() =>
                                        setStartingAgent({
                                          source: {
                                            kind: 'ticket',
                                            ticketKey: ticket.key,
                                            connectionId: ticket.connectionId,
                                          },
                                          workMode: 'plan',
                                        })
                                      }
                                    >
                                      Analyse
                                    </Button>
                                    <Button
                                      icon={Bot}
                                      onClick={() =>
                                        setStartingAgent({
                                          source: {
                                            kind: 'ticket',
                                            ticketKey: ticket.key,
                                            connectionId: ticket.connectionId,
                                          },
                                        })
                                      }
                                    >
                                      Start agent
                                    </Button>
                                  </>
                                )}
                                <LogTimeButton ticket={ticket} />
                                <TimerToggleButton
                                  ticketKey={ticket.key}
                                  ticketSummary={ticket.summary}
                                  connectionId={ticket.connectionId}
                                />
                              </div>
                            }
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
                            <div className={styles.inlineRow}>
                              <ButtonLink
                                link={
                                  <Link {...ticketLink(workspaceId, next.key, next.connectionId)} />
                                }
                              >
                                Open {next.key}
                              </ButtonLink>
                              {!workspace.archived && (
                                <>
                                  <Button
                                    icon={Compass}
                                    onClick={() =>
                                      setStartingAgent({
                                        source: {
                                          kind: 'ticket',
                                          ticketKey: next.key,
                                          connectionId: next.connectionId,
                                        },
                                        workMode: 'plan',
                                      })
                                    }
                                  >
                                    Analyse {next.key}
                                  </Button>
                                  <Button
                                    icon={Bot}
                                    onClick={() =>
                                      setStartingAgent({
                                        source: {
                                          kind: 'ticket',
                                          ticketKey: next.key,
                                          connectionId: next.connectionId,
                                        },
                                      })
                                    }
                                  >
                                    Start agent
                                  </Button>
                                </>
                              )}
                            </div>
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
                            opener={
                              <Link
                                to="/w/$workspaceId/reviews/$changeId"
                                params={{ workspaceId, changeId: review.id }}
                              />
                            }
                            mark={
                              <StatusMark
                                kind={review.reviewState === 'updated' ? 'attention' : 'idle'}
                              >
                                {review.reviewState === 'updated' ? 'Updated' : 'New'}
                              </StatusMark>
                            }
                            title={review.title}
                            detail={
                              <>
                                <code className={styles.mono}>
                                  {review.repository} #{review.number}
                                </code>{' '}
                                by {review.author}
                                {review.checks === 'failed' ? ' · Checks failed' : ''}
                                {review.checks === 'passed' ? ' · Checks passed' : ''}
                              </>
                            }
                            meta={formatAgo(review.requestedAt ?? review.updatedAt)}
                            action={
                              <ButtonLink
                                link={
                                  <Link
                                    to="/w/$workspaceId/reviews/$changeId"
                                    params={{ workspaceId, changeId: review.id }}
                                  />
                                }
                              >
                                Review
                              </ButtonLink>
                            }
                          />
                        ))}
                      </List>
                    )}
                  </section>
                </Panel>
              )}

              {/* Background agents actively running */}
              {today.activeAgents.length > 0 && (
                <Panel title={`Working agents (${today.activeAgents.length})`} flush>
                  <List label="Working agents">
                    {today.activeAgents.map((agent) => (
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
                        detail={
                          <>
                            {agentTools[agent.tool].name} on <code>{agent.device}</code>
                            {agent.repository
                              ? ` · ${agent.repository}`
                              : agent.folder
                                ? ` · ${agent.folder}`
                                : ''}
                            {agent.doing ? ` · ${agent.doing}` : ''}
                          </>
                        }
                        meta={formatAgo(agent.changedAt)}
                      />
                    ))}
                  </List>
                </Panel>
              )}

              {/* Risks & upcoming follow-ups */}
              {(otherOpenNotes.length > 0 || !workspace.archived) && (
                <Panel
                  title="Risks and upcoming follow-ups"
                  flush
                  action={
                    !workspace.archived && (
                      <Button icon={Plus} onClick={() => openQuickAdd()}>
                        Add note
                      </Button>
                    )
                  }
                >
                  {otherOpenNotes.length === 0 ? (
                    <EmptyState title="No open risks or future follow-ups">
                      Press Add note or ⌘K to track someone you are waiting on or an upcoming risk.
                    </EmptyState>
                  ) : (
                    <List label="Risks and upcoming follow-ups">
                      {otherOpenNotes.map((note) => (
                        <NoteRow key={note.id} note={note} todayDate={today.date} />
                      ))}
                    </List>
                  )}
                </Panel>
              )}
            </div>
          );
        }}
      </Loaded>

      {startingAgent && (
        <StartAgentDialog
          source={startingAgent.source}
          initialWorkMode={startingAgent.workMode}
          onClose={() => setStartingAgent(null)}
        />
      )}
    </>
  );
}

function MyChangeActivityRow({
  workspaceId,
  archived,
  item,
  onFixConflicts,
}: {
  workspaceId: string;
  archived: boolean;
  item: TodayMyChangeItem;
  onFixConflicts: (changeId: string) => void;
}) {
  return (
    <ListRow
      opener={
        <Link
          to="/w/$workspaceId/reviews/$changeId"
          params={{ workspaceId, changeId: item.id }}
          search={{ list: 'mine' }}
        />
      }
      mark={<MyChangeMark item={item} />}
      title={item.title}
      detail={
        <span className={styles.prBadges}>
          <code className={styles.mono}>
            {item.repository} #{item.number}
          </code>
          {item.changesRequested && <span>· Changes requested</span>}
          {item.unreadCommentsCount > 0 ? (
            <span>
              · {item.unreadCommentsCount} new comment
              {item.unreadCommentsCount === 1 ? '' : 's'}
            </span>
          ) : item.commentsCount > 0 ? (
            <span>
              · {item.commentsCount} unresolved comment{item.commentsCount === 1 ? '' : 's'}
            </span>
          ) : null}
          {item.conflicts && <span>· Merge conflicts</span>}
          {item.checks === 'failed' && <span>· Checks failed</span>}
          {item.aiFindingsCount > 0 && (
            <span>
              · {item.aiFindingsCount} AI finding{item.aiFindingsCount === 1 ? '' : 's'}
            </span>
          )}
        </span>
      }
      meta={formatAgo(item.updatedAt)}
      action={
        <div className={styles.inlineRow}>
          {item.conflicts && !archived && (
            <Button icon={GitMerge} onClick={() => onFixConflicts(item.id)}>
              Fix conflicts
            </Button>
          )}
          <ButtonLink
            link={
              <Link
                to="/w/$workspaceId/reviews/$changeId"
                params={{ workspaceId, changeId: item.id }}
                search={{ list: 'mine' }}
              />
            }
          >
            Open change
          </ButtonLink>
        </div>
      }
    >
      {item.latestComments.length > 0 && (
        <div>
          {item.latestComments.map((comment) => (
            <div key={comment.id} className={styles.prPreview}>
              <div>
                <span className={styles.prPreviewAuthor}>{comment.author}</span> ·{' '}
                <span className={styles.muted}>{formatAgo(comment.createdAt)}</span>
              </div>
              <div>{comment.body}</div>
            </div>
          ))}
        </div>
      )}
    </ListRow>
  );
}

function MyChangeMark({ item }: { item: TodayMyChangeItem }) {
  if (item.changesRequested) {
    return <StatusMark kind="failure">Changes requested</StatusMark>;
  }
  if (item.unreadCommentsCount > 0) {
    return (
      <StatusMark kind="attention">
        {`${item.unreadCommentsCount} new comment${item.unreadCommentsCount === 1 ? '' : 's'}`}
      </StatusMark>
    );
  }
  if (item.conflicts) {
    return <StatusMark kind="attention">Conflicts</StatusMark>;
  }
  if (item.checks === 'failed') {
    return <StatusMark kind="failure">Checks failed</StatusMark>;
  }
  if (item.commentsCount > 0) {
    return <StatusMark kind="note">Comments</StatusMark>;
  }
  if (item.aiFindingsCount > 0) {
    return <StatusMark kind="note">{`${item.aiFindingsCount} findings`}</StatusMark>;
  }
  return <StatusMark kind="success">Ready</StatusMark>;
}

function ScheduleEventRow({
  event,
  nowMs,
  timeZone,
}: {
  event: TodayCalendarEvent;
  nowMs: number;
  timeZone: string;
}) {
  const startMs = Date.parse(event.startAt);
  const endMs = Date.parse(event.endAt);
  const isNow = !event.allDay && nowMs >= startMs && nowMs < endMs;
  const minsUntil = Math.round((startMs - nowMs) / 60_000);
  const isSoon = !event.allDay && minsUntil > 0 && minsUntil <= 30;
  const isPast = !event.allDay && endMs <= nowMs;

  const timeText = event.allDay
    ? 'All day'
    : `${formatClockTime(startMs, timeZone)} – ${formatClockTime(endMs, timeZone)}`;

  return (
    <ListRow
      title={event.title}
      mark={
        isNow ? (
          <StatusMark kind="progress">Happening now</StatusMark>
        ) : isSoon ? (
          <StatusMark kind="attention">{`In ${minsUntil}m`}</StatusMark>
        ) : isPast ? (
          <StatusMark kind="off">Ended</StatusMark>
        ) : event.status === 'tentative' ? (
          <StatusMark kind="idle">Tentative</StatusMark>
        ) : (
          <StatusMark kind="note">Scheduled</StatusMark>
        )
      }
      detail={
        <span className={styles.inlineRow}>
          <span className={styles.eventTime}>{timeText}</span>
          <span>{event.calendarLabel}</span>
          {event.location && <span>· {event.location}</span>}
          {event.organizer && <span>· {event.organizer}</span>}
        </span>
      }
      action={
        event.meetingUrl && (
          <ExternalLink href={event.meetingUrl}>
            <Video size={14} aria-hidden /> Join meeting
          </ExternalLink>
        )
      }
    />
  );
}

function formatClockTime(utcMs: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(utcMs));
  } catch {
    return new Date(utcMs).toISOString().slice(11, 16);
  }
}

function formatReadableDay(isoDate: string): string {
  const [y = 2026, m = 1, d = 1] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  }).format(new Date(Date.UTC(y, m - 1, d)));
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
              {inProgress && item.titles.reviewsAwaiting.length === 0 ? (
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
