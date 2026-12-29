import {
  type CalendarConnection,
  listCalendarEventsRoute,
  syncCalendarsRoute,
  type TodayCalendarEvent,
} from '@eng/contracts';
import {
  Button,
  Dialog,
  EmptyState,
  ExternalLink,
  IconButton,
  List,
  ListRow,
  Notice,
  PageHeader,
  Panel,
  Select,
  StatusMark,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { formatAgo } from '../shared/format-time';
import { useMedia } from '../shared/use-media';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import {
  type CalendarView,
  eventOccursOnDay,
  formatClock,
  formatDayHeading,
  formatEventDuration,
  formatEventTimeRange,
  formatRangeTitle,
  formatShortWeekday,
  layoutDayEvents,
  monthGridDates,
  nowMinutesInZone,
  parseIsoDate,
  stepAnchor,
  todayIso,
  visibleRange,
  weekDates,
} from './calendar-layout';
import styles from './calendar-page.module.css';
import dayStyles from './day.module.css';
import { browserTimeZone } from './format-duration';
import { hasEnded } from './today-rows';

const hourHeight = 56;
const hours = Array.from({ length: 24 }, (_, hour) => hour);
const weekdayHeaders = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const lookEveryMs = 60_000;

export function CalendarPage() {
  useWorkspacePage('Calendar');
  const workspace = useWorkspace();
  const navigate = useNavigate();
  const timeZone = browserTimeZone();
  const isCompact = useMedia('(max-width: 767px)');
  const today = todayIso(timeZone);

  const [view, setView] = useState<CalendarView>(() =>
    matchMedia('(max-width: 767px)').matches ? 'day' : 'week',
  );
  const [anchor, setAnchor] = useState(today);
  const [calendarFilter, setCalendarFilter] = useState('all');
  const [selectedEvent, setSelectedEvent] = useState<TodayCalendarEvent>();

  const range = useMemo(() => visibleRange(view, anchor), [view, anchor]);
  const params = { workspaceId: workspace.id };
  const query = useQuery({
    ...hubQuery(listCalendarEventsRoute, {
      params,
      query: { from: range.from, to: range.to, tz: timeZone },
    }),
    refetchInterval: lookEveryMs,
  });
  const sync = useHubMutation(syncCalendarsRoute);
  const nowMs = useNow(30_000);

  const data = query.data;
  const enabledCalendars = useMemo(
    () => data?.calendars.filter((cal) => cal.enabled) ?? [],
    [data?.calendars],
  );

  // Do not show the calendar page when no calendar is integrated in this workspace.
  useEffect(() => {
    if (data && enabledCalendars.length === 0) {
      void navigate({
        to: '/w/$workspaceId/today',
        params: { workspaceId: workspace.id },
        replace: true,
      });
    }
  }, [data, enabledCalendars.length, navigate, workspace.id]);

  const filteredEvents = useMemo(() => {
    const events = data?.events ?? [];
    if (calendarFilter === 'all') return events;
    return events.filter((event) => event.calendarId === calendarFilter);
  }, [data?.events, calendarFilter]);

  if (data && enabledCalendars.length === 0) return null;

  const rangeTitle = formatRangeTitle(view, anchor);

  return (
    <div className={styles.page}>
      <PageHeader
        title="Calendar"
        detail={
          data?.lastSyncedAt ? `Synced ${formatAgo(data.lastSyncedAt)}` : 'Connected calendars'
        }
      >
        {!workspace.archived && (
          <Button
            icon={RefreshCw}
            pending={sync.isPending}
            onClick={() => sync.mutate({ params, body: {} })}
          >
            Sync
          </Button>
        )}
      </PageHeader>

      {sync.error && <Notice kind="error" title={sync.error.message} />}
      {data?.syncProblem && <Notice kind="warning" title={data.syncProblem} />}

      <Panel flush>
        <div className={styles.toolbar}>
          <div className={styles.navGroup}>
            <div className={styles.stepButtons}>
              <IconButton
                icon={ChevronLeft}
                label={`Previous ${view}`}
                onClick={() => setAnchor((current) => stepAnchor(view, current, -1))}
              />
              <Button onClick={() => setAnchor(today)}>Today</Button>
              <IconButton
                icon={ChevronRight}
                label={`Next ${view}`}
                onClick={() => setAnchor((current) => stepAnchor(view, current, 1))}
              />
            </div>
            <span className={styles.rangeLabel}>{rangeTitle}</span>
          </div>

          <div className={styles.rightControls}>
            {enabledCalendars.length > 1 && (
              <div className={styles.calendarFilter}>
                <Select
                  label="Calendar"
                  hideLabel
                  value={calendarFilter}
                  onChange={setCalendarFilter}
                  options={[
                    { value: 'all', label: 'All calendars' },
                    ...enabledCalendars.map((cal: CalendarConnection) => ({
                      value: cal.id,
                      label: cal.label,
                    })),
                  ]}
                />
              </div>
            )}
            <fieldset className={styles.segmented} aria-label="Calendar view">
              {(['day', 'week', 'month'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  className={styles.segmentButton}
                  aria-pressed={view === option}
                  onClick={() => setView(option)}
                >
                  {option === 'day' ? 'Day' : option === 'week' ? 'Week' : 'Month'}
                </button>
              ))}
            </fieldset>
          </div>
        </div>
      </Panel>

      <Loaded query={query} label="Loading calendar">
        {() => (
          <>
            {view === 'day' && (
              <DayView
                anchor={anchor}
                today={today}
                events={filteredEvents}
                timeZone={timeZone}
                nowMs={nowMs}
                onSelectDay={setAnchor}
                onSelectEvent={setSelectedEvent}
              />
            )}
            {view === 'week' &&
              (isCompact ? (
                <CompactWeekView
                  anchor={anchor}
                  today={today}
                  events={filteredEvents}
                  timeZone={timeZone}
                  nowMs={nowMs}
                  onSelectEvent={setSelectedEvent}
                />
              ) : (
                <WeekGridView
                  anchor={anchor}
                  today={today}
                  events={filteredEvents}
                  timeZone={timeZone}
                  nowMs={nowMs}
                  onOpenDay={(day) => {
                    setAnchor(day);
                    setView('day');
                  }}
                  onSelectEvent={setSelectedEvent}
                />
              ))}
            {view === 'month' && (
              <MonthView
                anchor={anchor}
                today={today}
                events={filteredEvents}
                timeZone={timeZone}
                nowMs={nowMs}
                onSelectDay={setAnchor}
                onSelectEvent={setSelectedEvent}
              />
            )}
          </>
        )}
      </Loaded>

      <EventDetailDialog
        event={selectedEvent}
        timeZone={timeZone}
        nowMs={nowMs}
        onClose={() => setSelectedEvent(undefined)}
      />
    </div>
  );
}

interface ViewProps {
  anchor: string;
  today: string;
  events: readonly TodayCalendarEvent[];
  timeZone: string;
  nowMs: number;
  onSelectEvent: (event: TodayCalendarEvent) => void;
}

function DayView({
  anchor,
  today,
  events,
  timeZone,
  nowMs,
  onSelectDay,
  onSelectEvent,
}: ViewProps & { onSelectDay: (day: string) => void }) {
  const days = weekDates(anchor);
  const dayEvents = events.filter((event) => eventOccursOnDay(event, anchor, timeZone));

  return (
    <Panel flush>
      <fieldset className={styles.weekStrip} aria-label="Days of the week">
        {days.map((day) => {
          const isSelected = day === anchor;
          const isToday = day === today;
          const hasAny = events.some((event) => eventOccursOnDay(event, day, timeZone));
          return (
            <button
              key={day}
              type="button"
              aria-pressed={isSelected}
              className={`${styles.stripDay} ${isSelected ? styles.stripDaySelected : ''}`}
              onClick={() => onSelectDay(day)}
            >
              <span className={styles.stripWeekday}>{formatShortWeekday(day)}</span>
              <span className={`${styles.stripNumber} ${isToday ? styles.stripTodayNumber : ''}`}>
                {parseIsoDate(day).day}
              </span>
              <span className={hasAny ? styles.stripDot : styles.stripDotEmpty} aria-hidden />
            </button>
          );
        })}
      </fieldset>

      {dayEvents.length === 0 ? (
        <EmptyState title="No meetings">
          {anchor === today
            ? 'Your calendar is clear today.'
            : `Nothing scheduled for ${formatDayHeading(anchor)}.`}
        </EmptyState>
      ) : (
        <List label={`Events on ${formatDayHeading(anchor)}`}>
          {dayEvents.map((event) => (
            <CalendarEventRow
              key={event.id}
              event={event}
              nowMs={nowMs}
              timeZone={timeZone}
              onSelect={onSelectEvent}
            />
          ))}
        </List>
      )}
    </Panel>
  );
}

function CompactWeekView({ anchor, today, events, timeZone, nowMs, onSelectEvent }: ViewProps) {
  const days = weekDates(anchor);
  return (
    <Panel flush>
      {days.map((day) => {
        const dayEvents = events.filter((event) => eventOccursOnDay(event, day, timeZone));
        return (
          <div key={day}>
            <div className={styles.agendaDayHead}>
              <span>{formatDayHeading(day)}</span>
              {day === today && <StatusMark kind="progress">Today</StatusMark>}
            </div>
            {dayEvents.length === 0 ? (
              <div className={styles.agendaDayEmpty}>No meetings</div>
            ) : (
              <List label={`Events on ${formatDayHeading(day)}`}>
                {dayEvents.map((event) => (
                  <CalendarEventRow
                    key={`${day}-${event.id}`}
                    event={event}
                    nowMs={nowMs}
                    timeZone={timeZone}
                    onSelect={onSelectEvent}
                  />
                ))}
              </List>
            )}
          </div>
        );
      })}
    </Panel>
  );
}

function WeekGridView({
  anchor,
  today,
  events,
  timeZone,
  nowMs,
  onOpenDay,
  onSelectEvent,
}: ViewProps & { onOpenDay: (day: string) => void }) {
  const days = weekDates(anchor);
  const scrollRef = useRef<HTMLDivElement>(null);

  const allDayByDay = useMemo(
    () =>
      days.map((day) =>
        events.filter((event) => event.allDay && eventOccursOnDay(event, day, timeZone)),
      ),
    [days, events, timeZone],
  );
  const hasAnyAllDay = allDayByDay.some((list) => list.length > 0);

  const positionedByDay = useMemo(
    () => days.map((day) => layoutDayEvents(events, day, timeZone)),
    [days, events, timeZone],
  );

  // Scroll to working hours (07:30) or an hour before the earliest event when the grid mounts.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let earliestMin = 8 * 60;
    for (const dayList of positionedByDay) {
      const first = dayList[0];
      if (first && first.startMin < earliestMin) earliestMin = first.startMin;
    }
    const targetMin = Math.max(0, Math.min(earliestMin - 30, 8 * 60));
    el.scrollTop = (targetMin / 60) * hourHeight;
  }, [positionedByDay]);

  const nowMinutes = nowMinutesInZone(timeZone, nowMs);
  const totalHeight = 24 * hourHeight;

  return (
    <Panel flush>
      <div className={styles.weekGridWrap}>
        <div ref={scrollRef} className={styles.timeGridScroll}>
          <div className={styles.weekStickyTop}>
            <div className={styles.weekHeader}>
              <div className={styles.gutterHeader} />
              {days.map((day) => {
                const isToday = day === today;
                return (
                  <button
                    key={day}
                    type="button"
                    className={`${styles.weekDayHeader} ${isToday ? styles.weekDayHeaderToday : ''}`}
                    onClick={() => onOpenDay(day)}
                  >
                    <span className={styles.stripWeekday}>{formatShortWeekday(day)}</span>
                    <span
                      className={`${styles.stripNumber} ${isToday ? styles.stripTodayNumber : ''}`}
                    >
                      {parseIsoDate(day).day}
                    </span>
                  </button>
                );
              })}
            </div>

            {hasAnyAllDay && (
              <div className={styles.allDayRow}>
                <div className={styles.allDayGutter}>All day</div>
                {days.map((day, index) => (
                  <div key={day} className={styles.allDayCell}>
                    {(allDayByDay[index] ?? []).map((event) => (
                      <button
                        key={`${day}-${event.id}`}
                        type="button"
                        className={styles.allDayChip}
                        title={event.title}
                        onClick={() => onSelectEvent(event)}
                      >
                        {event.title}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className={styles.timeGridBody} style={{ height: `${totalHeight}px` }}>
            <div className={styles.timeGutter}>
              {hours.map((hour) =>
                hour === 0 ? null : (
                  <span
                    key={hour}
                    className={styles.hourLabel}
                    style={{ top: `${hour * hourHeight}px` }}
                  >
                    {`${String(hour).padStart(2, '0')}:00`}
                  </span>
                ),
              )}
            </div>

            {days.map((day, index) => {
              const isToday = day === today;
              const items = positionedByDay[index] ?? [];
              return (
                <div
                  key={day}
                  className={`${styles.dayColumn} ${isToday ? styles.dayColumnToday : ''}`}
                >
                  {hours.map((hour) => (
                    <div
                      key={hour}
                      className={styles.hourSlot}
                      style={{ height: `${hourHeight}px` }}
                    />
                  ))}

                  {isToday && (
                    <div
                      className={styles.nowLine}
                      style={{ top: `${(nowMinutes / 60) * hourHeight}px` }}
                      aria-hidden
                    >
                      <span className={styles.nowDot} />
                    </div>
                  )}

                  {items.map(({ event, startMin, endMin, column, totalColumns }) => {
                    const top = (startMin / 60) * hourHeight;
                    const height = Math.max(22, ((endMin - startMin) / 60) * hourHeight - 2);
                    const widthPct = 100 / totalColumns;
                    const leftPct = column * widthPct;
                    const ended = hasEnded(event, nowMs);
                    const className = [
                      styles.eventBlock,
                      event.status === 'tentative' ? styles.eventBlockTentative : '',
                      ended ? styles.eventBlockEnded : '',
                    ]
                      .filter(Boolean)
                      .join(' ');
                    return (
                      <button
                        key={`${day}-${event.id}`}
                        type="button"
                        className={className}
                        style={{
                          top: `${top}px`,
                          height: `${height}px`,
                          left: `calc(${leftPct}% + 2px)`,
                          width: `calc(${widthPct}% - 4px)`,
                        }}
                        title={`${event.title} (${formatEventTimeRange(event, timeZone)})`}
                        onClick={() => onSelectEvent(event)}
                      >
                        <span className={styles.eventBlockTitle}>{event.title}</span>
                        {height >= 36 && (
                          <span className={styles.eventBlockTime}>
                            {formatEventTimeRange(event, timeZone)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Panel>
  );
}

function MonthView({
  anchor,
  today,
  events,
  timeZone,
  nowMs,
  onSelectDay,
  onSelectEvent,
}: ViewProps & { onSelectDay: (day: string) => void }) {
  const grid = monthGridDates(anchor);
  const currentMonth = parseIsoDate(anchor).month;
  const selectedDayEvents = events.filter((event) => eventOccursOnDay(event, anchor, timeZone));

  return (
    <div className={styles.page}>
      <Panel flush>
        <div className={styles.monthWeekdays}>
          {weekdayHeaders.map((label) => (
            <div key={label} className={styles.monthWeekday}>
              {label}
            </div>
          ))}
        </div>
        <div className={styles.monthGrid}>
          {grid.map((day) => {
            const parts = parseIsoDate(day);
            const isOutside = parts.month !== currentMonth;
            const isToday = day === today;
            const isSelected = day === anchor;
            const dayEvents = events.filter((event) => eventOccursOnDay(event, day, timeZone));
            const shown = dayEvents.slice(0, 3);
            const overflow = dayEvents.length - shown.length;

            const className = [
              styles.monthCell,
              isOutside ? styles.monthCellOutside : '',
              isSelected ? styles.monthCellSelected : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <button
                key={day}
                type="button"
                aria-pressed={isSelected}
                aria-label={`${formatDayHeading(day)}, ${dayEvents.length} ${dayEvents.length === 1 ? 'event' : 'events'}`}
                className={className}
                onClick={() => onSelectDay(day)}
              >
                <div className={styles.monthCellHead}>
                  <span
                    className={`${styles.monthDayNumber} ${isToday ? styles.monthDayToday : ''}`}
                  >
                    {parts.day}
                  </span>
                </div>
                {shown.map((event) => (
                  <div key={`${day}-${event.id}`} className={styles.monthEventPreview}>
                    {!event.allDay && (
                      <span className={styles.monthEventTime}>
                        {formatClock(event.startAt, timeZone)}
                      </span>
                    )}
                    <span className={styles.monthEventTitle}>{event.title}</span>
                  </div>
                ))}
                {overflow > 0 && <span className={styles.monthMore}>{`+${overflow} more`}</span>}
                {dayEvents.length > 0 && (
                  <div className={styles.monthMobileDots} aria-hidden>
                    {dayEvents.slice(0, 3).map((event) => (
                      <span key={`${day}-dot-${event.id}`} className={styles.monthMobileDot} />
                    ))}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </Panel>

      <Panel title={formatDayHeading(anchor)} flush>
        {selectedDayEvents.length === 0 ? (
          <EmptyState title="No meetings">
            {anchor === today
              ? 'Your calendar is clear today.'
              : `Nothing scheduled for ${formatDayHeading(anchor)}.`}
          </EmptyState>
        ) : (
          <List label={`Events on ${formatDayHeading(anchor)}`}>
            {selectedDayEvents.map((event) => (
              <CalendarEventRow
                key={event.id}
                event={event}
                nowMs={nowMs}
                timeZone={timeZone}
                onSelect={onSelectEvent}
              />
            ))}
          </List>
        )}
      </Panel>
    </div>
  );
}

function CalendarEventRow({
  event,
  nowMs,
  timeZone,
  onSelect,
}: {
  event: TodayCalendarEvent;
  nowMs: number;
  timeZone: string;
  onSelect: (event: TodayCalendarEvent) => void;
}) {
  const { title, calendarLabel, location, organizer, meetingUrl } = event;
  const time = formatEventTimeRange(event, timeZone);
  return (
    <ListRow
      opener={<button type="button" onClick={() => onSelect(event)} />}
      title={title}
      mark={<EventMark event={event} nowMs={nowMs} />}
      detail={
        <>
          <span className={dayStyles.eventTime}>{time}</span>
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

function EventMark({ event, nowMs }: { event: TodayCalendarEvent; nowMs: number }) {
  const startMs = Date.parse(event.startAt);
  const minutes = Math.ceil((startMs - nowMs) / 60_000);
  if (hasEnded(event, nowMs)) return <StatusMark kind="off">Ended</StatusMark>;
  if (!event.allDay && startMs <= nowMs) return <StatusMark kind="progress">Now</StatusMark>;
  if (!event.allDay && minutes > 0 && minutes <= 30) {
    return <StatusMark kind="attention">{`In ${minutes} min`}</StatusMark>;
  }
  if (event.status === 'tentative') return <StatusMark kind="idle">Tentative</StatusMark>;
  return <StatusMark kind="note">Scheduled</StatusMark>;
}

function EventDetailDialog({
  event,
  timeZone,
  nowMs,
  onClose,
}: {
  event: TodayCalendarEvent | undefined;
  timeZone: string;
  nowMs: number;
  onClose: () => void;
}) {
  if (!event) return null;
  const dayLabel = event.allDay
    ? formatDayHeading(event.startAt.slice(0, 10))
    : new Intl.DateTimeFormat('en-GB', {
        timeZone,
        weekday: 'long',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(new Date(event.startAt));

  return (
    <Dialog
      title={event.title}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      actions={
        <div className={styles.dialogActionsRow}>
          <Button onClick={onClose}>Close</Button>
          {event.meetingUrl && !hasEnded(event, nowMs) && (
            <ExternalLink href={event.meetingUrl} standalone>
              Join meeting
            </ExternalLink>
          )}
        </div>
      }
    >
      <dl className={styles.dialogFacts}>
        <dt>When</dt>
        <dd>{`${dayLabel} · ${formatEventTimeRange(event, timeZone)}`}</dd>
        <dt>Duration</dt>
        <dd>{formatEventDuration(event)}</dd>
        <dt>Calendar</dt>
        <dd>{event.calendarLabel}</dd>
        {event.status === 'tentative' && (
          <>
            <dt>Status</dt>
            <dd>Tentative</dd>
          </>
        )}
        {event.location && (
          <>
            <dt>Location</dt>
            <dd>{event.location}</dd>
          </>
        )}
        {event.organizer && (
          <>
            <dt>Organizer</dt>
            <dd>{event.organizer}</dd>
          </>
        )}
      </dl>
    </Dialog>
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
