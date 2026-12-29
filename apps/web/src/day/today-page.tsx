import { agentTools, readTodayRoute, refreshTodayRoute, type TodayResponse } from '@eng/contracts';
import {
  Button,
  ButtonLink,
  EmptyState,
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
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight, RefreshCw, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentStateMark } from '../agents/agent-words';
import { StartAgentDialog } from '../agents/start-agent-dialog';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { formatAgo } from '../shared/format-time';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import { BackupNotice } from '../workspaces/backup-notice';
import { AllWorkspacesToday } from './all-workspaces-today';
import styles from './day.module.css';
import { useDayShell } from './day-shell-context';
import { browserTimeZone, formatElapsed, formatTracked } from './format-duration';
import { JiraFailure } from './jira-failure';
import { sortTickets, useJiraTickets } from './jira-queries';
import { whatNeedsYou } from './needs-you';
import { NoteRow } from './note-row';
import { ticketLink } from './ticket-link';
import { type AgentToStart, EventRow, hasEnded, MyChangeRow, TodayTicketRow } from './today-rows';

/** What the hub finds in the background shows up without a press. */
const lookEveryMs = 60_000;

export function TodayPage() {
  useWorkspacePage('Today');
  const timeZone = browserTimeZone();
  const [showsAll, setShowsAll] = useState(false);
  const toggle = (
    <Switch
      label="All workspaces"
      checked={showsAll}
      onChange={(event) => setShowsAll(event.target.checked)}
    />
  );
  if (!showsAll) return <WorkspaceToday timeZone={timeZone} toggle={toggle} />;
  return (
    <>
      <PageHeader title="Today">{toggle}</PageHeader>
      <AllWorkspacesToday timeZone={timeZone} />
    </>
  );
}

function WorkspaceToday({ timeZone, toggle }: { timeZone: string; toggle: React.ReactNode }) {
  const workspace = useWorkspace();
  const params = { workspaceId: workspace.id };
  const query = useQuery({
    ...hubQuery(readTodayRoute, { params, query: { tz: timeZone } }),
    refetchInterval: lookEveryMs,
  });
  const refresh = useHubMutation(refreshTodayRoute);
  const [agentToStart, setAgentToStart] = useState<AgentToStart>();
  const today = query.data;

  return (
    <>
      <PageHeader
        title="Today"
        detail={
          today && (
            <>
              {formatWeekday(today.date)} ·{' '}
              <TextLink>
                <Link to="/w/$workspaceId/time" params={params}>
                  {formatTracked(today.todayLoggedSeconds)} logged
                </Link>
              </TextLink>
            </>
          )
        }
      >
        {!workspace.archived && (
          <Button
            icon={RefreshCw}
            pending={refresh.isPending}
            onClick={() => refresh.mutate({ params })}
          >
            Refresh
          </Button>
        )}
        {toggle}
      </PageHeader>

      {refresh.error && <Notice kind="error" title={refresh.error.message} />}
      <BackupNotice />
      <Loaded query={query} label="Loading Today">
        {(data) => <Sections today={data} timeZone={timeZone} onStartAgent={setAgentToStart} />}
      </Loaded>

      {agentToStart && (
        <StartAgentDialog
          source={agentToStart.source}
          initialWorkMode={agentToStart.workMode}
          onClose={() => setAgentToStart(undefined)}
        />
      )}
    </>
  );
}

interface SectionsProps {
  today: TodayResponse;
  timeZone: string;
  onStartAgent: (agent: AgentToStart) => void;
}

/** In the order of what needs the user first (DY-7). Sections with nothing to say stay away. */
function Sections({ today, timeZone, onStartAgent }: SectionsProps) {
  const { id: workspaceId, archived } = useWorkspace();
  const jira = useJiraTickets(workspaceId);
  const { inProgress, next } = sortTickets(jira);
  const { needsYou, schedule, runningTimer, activeAgents, reviewsAwaiting } = today;

  const { changes: myChanges, count: needsYouCount } = whatNeedsYou(today);
  const dueIds = new Set([...needsYou.followUpsDue, ...needsYou.blockers].map(({ id }) => id));
  const laterNotes = today.openNotes.filter(({ id }) => !dueIds.has(id));

  const failedForges = today.forgeSources.filter(({ problem }) => problem);
  const isJiraKnown = Boolean(jira.connections.data) && jira.loading.length === 0;
  const hasTickets = inProgress.length + jira.failed.length + jira.loading.length > 0;
  const hasReviews = reviewsAwaiting.length + failedForges.length > 0;
  const hasJira = jira.sites.length > 0;
  const hasCalendar = schedule.calendarsCount > 0;
  const isClear =
    needsYouCount === 0 &&
    !runningTimer &&
    schedule.events.length === 0 &&
    !schedule.syncProblem &&
    activeAgents.length === 0 &&
    !hasReviews &&
    !hasTickets &&
    isJiraKnown;

  return (
    <div className={styles.column}>
      {needsYouCount > 0 && (
        <Panel title={`Needs you (${needsYouCount})`} flush>
          <List label="Needs you">
            {needsYou.agents.map((agent) => (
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
            {needsYou.questions.map(({ id, askedBy, text }) => (
              <ListRow
                key={id}
                opener={<Link to="/w/$workspaceId/agents" params={{ workspaceId }} />}
                mark={<StatusMark kind="attention">Asks you</StatusMark>}
                title={askedBy}
                detail={text}
              />
            ))}
            {[...needsYou.followUpsDue, ...needsYou.blockers].map((note) => (
              <NoteRow key={note.id} note={note} todayDate={today.date} />
            ))}
            {myChanges.map((item) => (
              <MyChangeRow key={item.id} {...{ workspaceId, archived, item, onStartAgent }} />
            ))}
          </List>
        </Panel>
      )}

      {isClear && (
        <Panel flush>
          <EmptyState
            title="You are clear"
            action={
              !archived &&
              !(hasJira && hasCalendar) && <ConnectLinks {...{ hasJira, hasCalendar }} />
            }
          >
            Nothing needs you now. Quick add notes a blocker, a risk, or someone you wait for.
          </EmptyState>
        </Panel>
      )}

      {runningTimer && <TimerPanel timer={runningTimer} />}
      <SchedulePanel schedule={schedule} timeZone={timeZone} />

      {(hasTickets || next) && (
        <Panel title={inProgress.length > 0 || !next ? 'Tickets in progress' : 'Next ticket'} flush>
          {jira.failed.map((failure) => (
            <div key={failure.connection.id} className={styles.groupNotice}>
              <JiraFailure failure={failure} />
            </div>
          ))}
          {inProgress.length > 0 ? (
            <List label="Tickets in progress">
              {inProgress.map((ticket) => (
                <TodayTicketRow
                  key={`${ticket.connectionId}-${ticket.key}`}
                  showSite={jira.sites.length > 1}
                  {...{ workspaceId, archived, ticket, onStartAgent }}
                />
              ))}
            </List>
          ) : (
            next && (
              <List label="Next ticket">
                <TodayTicketRow
                  ticket={next}
                  showSite={jira.sites.length > 1}
                  {...{ workspaceId, archived, onStartAgent }}
                />
              </List>
            )
          )}
          {jira.loading.map(({ connection, host }) => (
            <ListPlaceholder key={connection.id} label={`Loading tickets from ${host}`} rows={1} />
          ))}
        </Panel>
      )}

      {hasReviews && (
        <Panel title="Changes awaiting review" flush>
          {failedForges.map(({ connectionId, label, problem }) => (
            <div key={connectionId} className={styles.groupNotice}>
              <Notice kind="error" title={`${label} could not be refreshed`}>
                <p>{problem}</p>
              </Notice>
            </div>
          ))}
          {reviewsAwaiting.length > 0 && (
            <List label="Changes awaiting review">
              {reviewsAwaiting.map((review) => (
                <ListRow
                  key={review.id}
                  opener={
                    <Link
                      to="/w/$workspaceId/reviews/$changeId"
                      params={{ workspaceId, changeId: review.id }}
                    />
                  }
                  mark={
                    <StatusMark kind={review.reviewState === 'updated' ? 'attention' : 'idle'}>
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
                      {review.checks === 'failed' && ' · Checks failed'}
                    </>
                  }
                  meta={formatAgo(review.requestedAt ?? review.updatedAt)}
                />
              ))}
            </List>
          )}
        </Panel>
      )}

      {activeAgents.length > 0 && (
        <Panel title="Agents at work" flush>
          <List label="Agents at work">
            {activeAgents.map((agent) => (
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
                detail={[
                  `${agentTools[agent.tool].name} on ${agent.device}`,
                  agent.repository ?? agent.folder,
                  agent.doing,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                meta={formatAgo(agent.changedAt)}
              />
            ))}
          </List>
        </Panel>
      )}

      {laterNotes.length > 0 && (
        <Panel title="Risks and later follow-ups" flush>
          <List label="Risks and later follow-ups">
            {laterNotes.map((note) => (
              <NoteRow key={note.id} note={note} todayDate={today.date} />
            ))}
          </List>
        </Panel>
      )}
    </div>
  );
}

/** What Today could show that the workspace doesn't have yet. */
function ConnectLinks({ hasJira, hasCalendar }: { hasJira: boolean; hasCalendar: boolean }) {
  const params = { workspaceId: useWorkspace().id };
  return (
    <div className={styles.inlineRow}>
      {!hasJira && (
        <ButtonLink link={<Link to="/w/$workspaceId/connections" params={params} />}>
          Connect Jira
        </ButtonLink>
      )}
      {!hasCalendar && (
        <ButtonLink link={<Link to="/w/$workspaceId/settings/integrations" params={params} />}>
          Connect calendar
        </ButtonLink>
      )}
    </div>
  );
}

function TimerPanel({ timer }: { timer: NonNullable<TodayResponse['runningTimer']> }) {
  const workspace = useWorkspace();
  const { stopTimer, isBusy } = useDayShell();
  const now = useNow(1_000);
  const { workspaceId, workspaceName, ticketKey, ticketSummary, connectionId, startedAt } = timer;
  return (
    <Panel title="Running timer" flush>
      <List label="Running timer">
        <ListRow
          opener={<Link {...ticketLink(workspaceId, ticketKey, connectionId)} />}
          mark={<StatusMark kind="progress">Running</StatusMark>}
          title={ticketSummary ?? ticketKey}
          detail={
            <>
              <code className={styles.mono}>{ticketKey}</code>
              {workspaceId !== workspace.id && ` in ${workspaceName}`}
            </>
          }
          meta={formatElapsed(Math.floor((now - Date.parse(startedAt)) / 1_000))}
          action={
            <Button
              icon={Square}
              disabled={isBusy}
              aria-label={`Stop running timer on ${ticketKey}`}
              onClick={stopTimer}
            >
              Stop
            </Button>
          }
        />
      </List>
    </Panel>
  );
}

/** What is still ahead. Meetings that ended are folded away under it. */
function SchedulePanel({
  schedule,
  timeZone,
}: {
  schedule: TodayResponse['schedule'];
  timeZone: string;
}) {
  const { id: workspaceId } = useWorkspace();
  const now = useNow(30_000);
  const { events, syncProblem, calendarsCount } = schedule;
  if (events.length === 0 && !syncProblem) return null;
  const ended = events.filter((event) => hasEnded(event, now));
  const ahead = events.filter((event) => !hasEnded(event, now));
  return (
    <Panel
      title="Schedule"
      action={
        calendarsCount > 0 && (
          <ButtonLink link={<Link to="/w/$workspaceId/calendar" params={{ workspaceId }} />}>
            Open calendar
          </ButtonLink>
        )
      }
      flush
    >
      {syncProblem && (
        <div className={styles.groupNotice}>
          <Notice kind="warning" title={syncProblem} />
        </div>
      )}
      {ahead.length > 0 && (
        <List label="Schedule">
          {ahead.map((event) => (
            <EventRow key={event.id} event={event} nowMs={now} timeZone={timeZone} />
          ))}
        </List>
      )}
      {ended.length > 0 && (
        <details className={styles.ended}>
          <summary>
            <ChevronRight size={16} aria-hidden />
            {ahead.length === 0 && 'No more meetings today. '}
            {ended.length} ended
          </summary>
          <List label="Ended meetings">
            {ended.map((event) => (
              <EventRow key={event.id} event={event} nowMs={now} timeZone={timeZone} />
            ))}
          </List>
        </details>
      )}
    </Panel>
  );
}

function useNow(everyMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

const formatWeekday = (date: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${date}T00:00:00Z`));
