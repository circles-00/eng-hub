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
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import { formatAgo } from '../shared/format-time';
import { useWorkspacePage } from '../shell/workspace';
import styles from './day.module.css';
import { TimerToggleButton, useDayShell } from './day-shell-context';
import { browserTimeZone, formatElapsed, formatTracked } from './format-duration';
import { NoteRow } from './note-row';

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
          today.needsYou.followUpsDue.length +
          today.needsYou.blockers.length;
        const failedJira = today.jiraSources.filter((source) => source.problem !== null);
        const failedForges = today.forgeSources.filter((source) => source.problem !== null);

        const isClear =
          needsYouCount === 0 &&
          today.runningTimer === null &&
          today.ticketsInProgress.length === 0 &&
          today.reviewsAwaiting.length === 0 &&
          failedJira.length === 0;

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
                    today.nextTicket ? (
                      <div className={styles.inlineRow}>
                        <ButtonLink
                          variant="main"
                          link={
                            <Link
                              to="/w/$workspaceId/tickets/$ticketKey"
                              params={{ workspaceId, ticketKey: today.nextTicket.key }}
                            />
                          }
                        >
                          Open {today.nextTicket.key}
                        </ButtonLink>
                        <TimerToggleButton
                          ticketKey={today.nextTicket.key}
                          ticketSummary={today.nextTicket.summary}
                        />
                      </div>
                    ) : today.jiraSources.length === 0 ? (
                      <ButtonLink
                        variant="main"
                        link={<Link to="/w/$workspaceId/connections" params={{ workspaceId }} />}
                      >
                        Connect Jira
                      </ButtonLink>
                    ) : undefined
                  }
                >
                  {today.nextTicket ? (
                    <>
                      Nothing needs you right now. Next assigned ticket:{' '}
                      <code className={styles.mono}>{today.nextTicket.key}</code> —{' '}
                      {today.nextTicket.summary}.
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
                      No agents, due follow-ups, or open blockers need you right now.
                    </EmptyState>
                  ) : (
                    <List label="Needs you">
                      {today.needsYou.agents.map((agent) => (
                        <ListRow
                          key={agent.id}
                          mark={<StatusMark kind="attention">Agent asks</StatusMark>}
                          title={agent.title}
                          detail={agent.why}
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
                            to="/w/$workspaceId/tickets/$ticketKey"
                            params={{
                              workspaceId: today.runningTimer.workspaceId,
                              ticketKey: today.runningTimer.ticketKey,
                            }}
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
                    <span className={styles.groupCount}>{today.ticketsInProgress.length}</span>
                  </h2>
                  {failedJira.map((source) => (
                    <div key={source.connectionId} className={styles.groupNotice}>
                      <Notice kind="error" title={`Jira (${source.site}) did not respond`}>
                        <p>{source.problem}</p>
                        <Button icon={RefreshCw} onClick={() => query.refetch()}>
                          Retry
                        </Button>
                      </Notice>
                    </div>
                  ))}
                  {today.ticketsInProgress.length === 0 ? (
                    failedJira.length === 0 && (
                      <EmptyState
                        title="No tickets in progress"
                        action={
                          today.nextTicket ? (
                            <ButtonLink
                              link={
                                <Link
                                  to="/w/$workspaceId/tickets/$ticketKey"
                                  params={{ workspaceId, ticketKey: today.nextTicket.key }}
                                />
                              }
                            >
                              Open {today.nextTicket.key}
                            </ButtonLink>
                          ) : undefined
                        }
                      >
                        {today.nextTicket
                          ? `Next assigned ticket: ${today.nextTicket.key} — ${today.nextTicket.summary}.`
                          : 'Assigned in-progress Jira tickets appear here.'}
                      </EmptyState>
                    )
                  ) : (
                    <List label="Tickets in progress">
                      {today.ticketsInProgress.map((ticket) => (
                        <ListRow
                          key={`${ticket.connectionId}-${ticket.key}`}
                          opener={
                            <Link
                              to="/w/$workspaceId/tickets/$ticketKey"
                              params={{ workspaceId, ticketKey: ticket.key }}
                            />
                          }
                          title={ticket.summary}
                          detail={
                            <>
                              <code className={styles.mono}>{ticket.key}</code>
                              {ticket.projectName
                                ? ` in ${ticket.projectName}`
                                : ` · ${ticket.site}`}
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
            <dt>In progress ({item.counts.inProgressTickets})</dt>
            <dd>
              {item.titles.inProgressTickets.length === 0 ? (
                <span className={styles.muted}>None</span>
              ) : (
                <ul className={styles.readOnlyList}>
                  {item.titles.inProgressTickets.map((title) => (
                    <li key={title}>{title}</li>
                  ))}
                </ul>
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
