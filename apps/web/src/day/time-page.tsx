import {
  type Connection,
  listTimeEntriesRoute,
  type TimeEntry,
  type TimeSpent,
} from '@eng/contracts';
import { Button, EmptyState, IconButton, PageHeader, Panel, Tabs } from '@eng/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Pencil,
  Upload,
} from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import { useWorkspacePage } from '../shell/workspace';
import styles from './day.module.css';
import { DraftTimeDialog } from './draft-time-dialog';
import { browserTimeZone, entryElapsedSeconds, formatDay, formatTracked } from './format-duration';
import { LogTimeButton } from './log-time-button';
import { todayLocalIso } from './parse-quick-add';
import { RedminePullDialog } from './redmine-pull-dialog';
import { RedminePushDialog } from './redmine-push-dialog';
import { useRedmineConnections } from './redmine-queries';
import { TimeEntryList } from './time-entry-list';

type TimeTab = 'day' | 'week' | 'unsynced';
type SyncDialog =
  | { kind: 'push'; scope: { scope: 'day'; date: string } | { scope: 'all' } }
  | { kind: 'pull'; scope: { scope: 'day'; date: string } | { scope: 'all' } };

export function TimePage() {
  const workspace = useWorkspacePage('Time');
  const timeZone = browserTimeZone();
  const [date, setDate] = useState(() => todayLocalIso());
  const [period, setPeriod] = useState<TimeTab>('day');
  const [editMode, setEditMode] = useState(false);
  const [syncDialog, setSyncDialog] = useState<SyncDialog>();
  const [draftOpen, setDraftOpen] = useState(false);

  const { primary: redmine } = useRedmineConnections(workspace.id);
  const query = useQuery({
    ...hubQuery(listTimeEntriesRoute, {
      params: { workspaceId: workspace.id },
      query: { tz: timeZone, date },
    }),
    placeholderData: keepPreviousData,
  });

  function shiftDate(deltaDays: number) {
    const [y, m, d] = date.split('-').map(Number);
    const next = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + deltaDays));
    setDate(
      `${String(next.getUTCFullYear()).padStart(4, '0')}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`,
    );
  }

  const unsyncedCount = query.data?.unsyncedEntries.length ?? 0;

  return (
    <>
      <PageHeader
        title="Time"
        detail={
          query.data ? (
            <span className={styles.tabular}>
              {formatMonthLabel(query.data.month)}:{' '}
              <strong>{formatTracked(query.data.monthTotalSeconds)}</strong> logged ·{' '}
              <strong>{query.data.monthLoggedDays}</strong>{' '}
              {query.data.monthLoggedDays === 1 ? 'day' : 'days'}
            </span>
          ) : undefined
        }
      >
        {!workspace.archived && (
          <Button icon={FileSpreadsheet} onClick={() => setDraftOpen(true)}>
            Draft logs
          </Button>
        )}
        {!workspace.archived && (
          <Button
            icon={editMode ? Check : Pencil}
            onClick={() => setEditMode((current) => !current)}
          >
            {editMode ? 'Done editing' : 'Edit'}
          </Button>
        )}
        <LogTimeButton main day={date} onSaved={({ spent }) => setDate(dayOf(spent))} />
      </PageHeader>

      <Loaded query={query} label="Loading time entries">
        {(summary) => {
          const dayUnsyncedCount = summary.dayEntries.filter(
            (e) => !e.redmine && !(e.spent.kind === 'clock' && e.spent.endedAt === null),
          ).length;

          return (
            <div className={styles.column}>
              {period !== 'unsynced' && (
                <Panel>
                  <div className={styles.toolbarRow}>
                    <div className={styles.dateNav}>
                      <IconButton
                        label="Previous day"
                        icon={ChevronLeft}
                        onClick={() => shiftDate(period === 'week' ? -7 : -1)}
                      />
                      <input
                        type="date"
                        aria-label="Day"
                        className={styles.dateInput}
                        value={date}
                        onChange={(event) => {
                          if (event.target.value) setDate(event.target.value);
                        }}
                      />
                      <IconButton
                        label="Next day"
                        icon={ChevronRight}
                        onClick={() => shiftDate(period === 'week' ? 7 : 1)}
                      />
                      {date !== todayLocalIso() && (
                        <Button variant="quiet" onClick={() => setDate(todayLocalIso())}>
                          Today
                        </Button>
                      )}
                    </div>
                    {redmine && !workspace.archived && (
                      <div className={styles.syncGroups}>
                        {period === 'day' && (
                          <div className={styles.syncGroup}>
                            <span className={styles.syncGroupLabel}>Day</span>
                            <Button
                              variant="quiet"
                              icon={Download}
                              onClick={() =>
                                setSyncDialog({
                                  kind: 'pull',
                                  scope: { scope: 'day', date: summary.date },
                                })
                              }
                            >
                              Pull
                            </Button>
                            {dayUnsyncedCount > 0 && (
                              <Button
                                variant="approve"
                                icon={Upload}
                                onClick={() =>
                                  setSyncDialog({
                                    kind: 'push',
                                    scope: { scope: 'day', date: summary.date },
                                  })
                                }
                              >
                                {`Push (${dayUnsyncedCount})`}
                              </Button>
                            )}
                          </div>
                        )}
                        {period === 'day' && <span className={styles.toolbarDivider} aria-hidden />}
                        <div className={styles.syncGroup}>
                          <span className={styles.syncGroupLabel}>All time</span>
                          <Button
                            variant="quiet"
                            icon={Download}
                            onClick={() =>
                              setSyncDialog({
                                kind: 'pull',
                                scope: { scope: 'all' },
                              })
                            }
                          >
                            Pull all
                          </Button>
                          {unsyncedCount > 0 && (
                            <Button
                              variant={period === 'day' ? 'normal' : 'approve'}
                              icon={Upload}
                              onClick={() =>
                                setSyncDialog({
                                  kind: 'push',
                                  scope: { scope: 'all' },
                                })
                              }
                            >
                              {`Push all (${unsyncedCount})`}
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </Panel>
              )}

              <Tabs
                label="Period"
                tabs={[
                  {
                    value: 'day' as const,
                    label: 'Day',
                    content: (
                      <div className={styles.period}>
                        <Panel
                          title={formatDay(summary.date)}
                          flush
                          action={
                            <strong className={styles.amount}>
                              {formatTracked(summary.dayTotals.totalSeconds)}
                            </strong>
                          }
                        >
                          {summary.dayEntries.length === 0 ? (
                            <EmptyState title="No time logged on this day" />
                          ) : (
                            <TimeEntryList
                              label="Time entries"
                              entries={summary.dayEntries}
                              day={summary.date}
                              editMode={editMode}
                            />
                          )}
                        </Panel>
                      </div>
                    ),
                  },
                  {
                    value: 'week' as const,
                    label: 'Week',
                    content: (
                      <div className={styles.period}>
                        <div className={styles.periodSummary}>
                          <div className={styles.periodSummaryTitle}>
                            <strong>
                              {formatDay(summary.weekStart)} – {formatDay(summary.weekEnd)}
                            </strong>
                            <span>
                              {summary.weekEntries.length}{' '}
                              {summary.weekEntries.length === 1 ? 'entry' : 'entries'}
                            </span>
                          </div>
                          <strong className={styles.amount}>
                            {formatTracked(summary.weekTotals.totalSeconds)}
                          </strong>
                        </div>
                        {summary.weekEntries.length === 0 ? (
                          <Panel flush>
                            <EmptyState title="No time logged in this week" />
                          </Panel>
                        ) : (
                          <GroupedByDay
                            entries={summary.weekEntries}
                            editMode={editMode}
                            redmine={workspace.archived ? undefined : redmine}
                            onPushDay={(day) =>
                              setSyncDialog({ kind: 'push', scope: { scope: 'day', date: day } })
                            }
                          />
                        )}
                      </div>
                    ),
                  },
                  {
                    value: 'unsynced' as const,
                    label: unsyncedCount > 0 ? `Unsynced (${unsyncedCount})` : 'Unsynced',
                    content: (
                      <div className={styles.period}>
                        <div className={styles.periodSummary}>
                          <div className={styles.periodSummaryTitle}>
                            <strong>Unsynced time entries</strong>
                            <span>
                              {summary.unsyncedEntries.length}{' '}
                              {summary.unsyncedEntries.length === 1 ? 'entry' : 'entries'} waiting
                              to sync
                            </span>
                          </div>
                          <div className={styles.inlineRow}>
                            <strong className={styles.amount}>
                              {formatTracked(summary.unsyncedSeconds)}
                            </strong>
                            {redmine && !workspace.archived && (
                              <>
                                <Button
                                  variant="quiet"
                                  icon={Download}
                                  onClick={() =>
                                    setSyncDialog({ kind: 'pull', scope: { scope: 'all' } })
                                  }
                                >
                                  Pull all
                                </Button>
                                {summary.unsyncedEntries.length > 0 && (
                                  <Button
                                    variant="approve"
                                    icon={Upload}
                                    onClick={() =>
                                      setSyncDialog({ kind: 'push', scope: { scope: 'all' } })
                                    }
                                  >
                                    {`Push all (${summary.unsyncedEntries.length})`}
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                        {summary.unsyncedEntries.length === 0 ? (
                          <Panel flush>
                            <EmptyState title="All time entries are synced">
                              {redmine
                                ? 'Every logged entry has been synced with Redmine.'
                                : 'Connect Redmine in Connections to sync your logged time.'}
                            </EmptyState>
                          </Panel>
                        ) : (
                          <GroupedByDay
                            entries={summary.unsyncedEntries}
                            editMode={editMode}
                            redmine={workspace.archived ? undefined : redmine}
                            onPushDay={(day) =>
                              setSyncDialog({ kind: 'push', scope: { scope: 'day', date: day } })
                            }
                          />
                        )}
                      </div>
                    ),
                  },
                ]}
                value={period}
                onChange={setPeriod}
              />
            </div>
          );
        }}
      </Loaded>

      {syncDialog?.kind === 'push' && redmine && (
        <RedminePushDialog
          workspaceId={workspace.id}
          connection={redmine}
          scope={syncDialog.scope}
          onClose={() => setSyncDialog(undefined)}
          onPullFirst={() => setSyncDialog({ kind: 'pull', scope: syncDialog.scope })}
        />
      )}
      {syncDialog?.kind === 'pull' && redmine && (
        <RedminePullDialog
          workspaceId={workspace.id}
          connection={redmine}
          scope={syncDialog.scope}
          onClose={() => setSyncDialog(undefined)}
        />
      )}
      {draftOpen && (
        <DraftTimeDialog
          workspaceId={workspace.id}
          initialFrom={`${date.slice(0, 7)}-01`}
          initialTo={date}
          onClose={() => setDraftOpen(false)}
        />
      )}
    </>
  );
}

const dayOf = (spent: TimeSpent) =>
  spent.kind === 'day' ? spent.day : todayLocalIso(new Date(spent.startedAt));

function formatMonthLabel(monthIso: string): string {
  const [year, month] = monthIso.split('-').map(Number);
  if (!year || !month) return monthIso;
  return new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function GroupedByDay({
  entries,
  editMode,
  redmine,
  onPushDay,
}: {
  entries: readonly TimeEntry[];
  editMode: boolean;
  redmine: Connection | undefined;
  onPushDay: (day: string) => void;
}) {
  if (entries.length === 0) return null;
  const groups = new Map<string, TimeEntry[]>();
  for (const entry of entries) {
    const key = dayOf(entry.spent);
    const list = groups.get(key);
    if (list) list.push(entry);
    else groups.set(key, [entry]);
  }
  const orderedDays = [...groups.keys()].sort((a, b) => b.localeCompare(a));
  const now = Date.now();

  return (
    <>
      {orderedDays.map((day) => {
        const dayEntries = groups.get(day) ?? [];
        const total = dayEntries.reduce((sum, e) => sum + entryElapsedSeconds(e, now), 0);
        const unsyncedInDay = dayEntries.filter(
          (e) => !e.redmine && !(e.spent.kind === 'clock' && e.spent.endedAt === null),
        ).length;
        return (
          <Panel
            key={day}
            title={formatDay(day)}
            flush
            action={
              <div className={styles.inlineRow}>
                {redmine && unsyncedInDay > 0 && (
                  <Button variant="quiet" icon={Upload} onClick={() => onPushDay(day)}>
                    {`Push (${unsyncedInDay})`}
                  </Button>
                )}
                <strong className={styles.amount}>{formatTracked(total)}</strong>
              </div>
            }
          >
            <TimeEntryList
              label={`Time entries for ${day}`}
              entries={dayEntries}
              day={day}
              editMode={editMode}
            />
          </Panel>
        );
      })}
    </>
  );
}
