import type {
  AgentSource,
  TicketSummary,
  TodayCalendarEvent,
  TodayMyChangeItem,
} from '@eng/contracts';
import { Button, ExternalLink, ListRow, StatusMark } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { Bot, Compass, GitMerge } from 'lucide-react';
import type { ComponentProps } from 'react';
import { FixComments } from '../agents/fix-comments';
import { unresolvedWords } from '../reviews/change-labels';
import { formatAgo } from '../shared/format-time';
import styles from './day.module.css';
import { TimerToggleButton } from './day-shell-context';
import { formatTracked } from './format-duration';
import { ticketLink } from './ticket-link';

export interface AgentToStart {
  source: AgentSource;
  workMode?: 'plan';
}

interface TicketRowProps {
  workspaceId: string;
  archived: boolean;
  ticket: TicketSummary;
  showSite: boolean;
  onStartAgent: (agent: AgentToStart) => void;
}

export function TodayTicketRow({
  workspaceId,
  archived,
  ticket,
  showSite,
  onStartAgent,
}: TicketRowProps) {
  const { key, summary, connectionId, status, site, trackedSeconds } = ticket;
  const source: AgentSource = { kind: 'ticket', ticketKey: key, connectionId };
  return (
    <ListRow
      flows
      opener={<Link {...ticketLink(workspaceId, key, connectionId)} />}
      title={summary}
      detail={
        <>
          <code className={styles.mono}>{key}</code> · {status}
          {showSite && ` · ${site}`}
          {trackedSeconds > 0 && ` · ${formatTracked(trackedSeconds)}`}
        </>
      }
      action={
        !archived && (
          <div className={styles.ticketActions}>
            <TimerToggleButton
              ticketKey={key}
              ticketSummary={summary}
              connectionId={connectionId}
              iconOnly
            />
            <div className={styles.rowActions}>
              <Button icon={Compass} onClick={() => onStartAgent({ source, workMode: 'plan' })}>
                Analyse
              </Button>
              <Button icon={Bot} onClick={() => onStartAgent({ source })}>
                Start agent
              </Button>
            </div>
          </div>
        )
      }
    />
  );
}

interface MyChangeRowProps {
  workspaceId: string;
  archived: boolean;
  item: TodayMyChangeItem;
  onStartAgent: (agent: AgentToStart) => void;
}

/** One of the user's own changes that waits for them. */
export function MyChangeRow({ workspaceId, archived, item, onStartAgent }: MyChangeRowProps) {
  const [first, ...others] = reasonsOf(item);
  return (
    <ListRow
      flows
      opener={
        <Link
          to="/w/$workspaceId/reviews/$changeId"
          params={{ workspaceId, changeId: item.id }}
          search={{ list: 'mine' }}
        />
      }
      mark={first && <StatusMark kind={first.kind}>{first.text}</StatusMark>}
      title={item.title}
      detail={
        <>
          <code className={styles.mono}>
            {item.repository} #{item.number}
          </code>
          {others.map(({ text }) => ` · ${text}`)}
        </>
      }
      action={
        !archived &&
        (item.conflicts || item.unresolvedThreadIds.length > 0) && (
          <div className={styles.rowActions}>
            {item.conflicts && (
              <Button
                icon={GitMerge}
                onClick={() => onStartAgent({ source: { kind: 'conflicts', changeId: item.id } })}
              >
                Fix conflicts
              </Button>
            )}
            <FixComments
              change={item}
              threadIds={item.unresolvedThreadIds}
              onStart={() =>
                onStartAgent({
                  source: {
                    kind: 'comments',
                    changeId: item.id,
                    threadIds: item.unresolvedThreadIds,
                  },
                })
              }
            />
          </div>
        )
      }
    >
      {item.latestComments.length > 0 && (
        <ul className={styles.comments} aria-label={`Latest comments on ${item.title}`}>
          {item.latestComments.map(({ id, author, body, createdAt }) => (
            <li key={id}>
              <strong>{author}</strong> <span className={styles.muted}>{formatAgo(createdAt)}</span>
              <p>{body}</p>
            </li>
          ))}
        </ul>
      )}
    </ListRow>
  );
}

interface Reason {
  kind: ComponentProps<typeof StatusMark>['kind'];
  text: string;
}

/** Why it waits for the user, the most pressing first. */
function reasonsOf(item: TodayMyChangeItem): Reason[] {
  const { unresolvedThreadIds, aiFindingsCount: findings } = item;
  const unresolved = unresolvedThreadIds.length;
  const reasons: (Reason | false)[] = [
    item.changesRequested && { kind: 'failure', text: 'Changes requested' },
    unresolved > 0 && { kind: 'attention', text: unresolvedWords(unresolved) },
    item.conflicts && { kind: 'attention', text: 'Conflicts' },
    item.checks === 'failed' && { kind: 'failure', text: 'Checks failed' },
    findings > 0 && { kind: 'note', text: count(findings, 'AI finding') },
  ];
  return reasons.filter((reason) => reason !== false);
}

const count = (number: number, thing: string) => `${number} ${thing}${number === 1 ? '' : 's'}`;

interface EventRowProps {
  event: TodayCalendarEvent;
  nowMs: number;
  timeZone: string;
}

export const hasEnded = ({ allDay, endAt }: TodayCalendarEvent, nowMs: number) =>
  !allDay && Date.parse(endAt) <= nowMs;

export function EventRow({ event, nowMs, timeZone }: EventRowProps) {
  const { title, allDay, calendarLabel, location, organizer, meetingUrl } = event;
  const time = allDay
    ? 'All day'
    : `${formatClockTime(event.startAt, timeZone)}–${formatClockTime(event.endAt, timeZone)}`;
  return (
    <ListRow
      title={title}
      mark={<EventMark event={event} nowMs={nowMs} />}
      detail={
        <>
          <span className={styles.eventTime}>{time}</span>
          {[calendarLabel, location, organizer].map((part) => part && ` · ${part}`)}
        </>
      }
      action={
        meetingUrl &&
        !hasEnded(event, nowMs) && (
          <ExternalLink href={meetingUrl} standalone>
            Join meeting
          </ExternalLink>
        )
      }
    />
  );
}

function EventMark({ event, nowMs }: Pick<EventRowProps, 'event' | 'nowMs'>) {
  const startMs = Date.parse(event.startAt);
  const minutes = Math.ceil((startMs - nowMs) / 60_000);
  if (hasEnded(event, nowMs)) return <StatusMark kind="off">Ended</StatusMark>;
  if (!event.allDay && startMs <= nowMs) return <StatusMark kind="progress">Now</StatusMark>;
  if (!event.allDay && minutes <= 30) {
    return <StatusMark kind="attention">{`In ${minutes} min`}</StatusMark>;
  }
  if (event.status === 'tentative') return <StatusMark kind="idle">Tentative</StatusMark>;
  return <StatusMark kind="note">Scheduled</StatusMark>;
}

const formatClockTime = (time: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(time));
