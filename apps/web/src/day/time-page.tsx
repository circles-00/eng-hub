import {
  listTimeEntriesRoute,
  type TimeEntry,
  type TimeSpent,
  type TimeTotalsBucket,
} from '@eng/contracts';
import { Button, EmptyState, IconButton, PageHeader, Panel, Tabs } from '@eng/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';
import { useWorkspacePage } from '../shell/workspace';
import styles from './day.module.css';
import { browserTimeZone, formatDay, formatTracked } from './format-duration';
import { LogTimeButton } from './log-time-button';
import { todayLocalIso } from './parse-quick-add';
import { ticketLink } from './ticket-link';
import { TimeEntryList } from './time-entry-list';

export function TimePage() {
  const workspace = useWorkspacePage('Time');
  const timeZone = browserTimeZone();
  const [date, setDate] = useState(() => todayLocalIso());
  const [period, setPeriod] = useState<'day' | 'week'>('day');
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

  return (
    <>
      <PageHeader title="Time">
        <LogTimeButton main day={date} onSaved={({ spent }) => setDate(dayOf(spent))} />
      </PageHeader>

      <Loaded query={query} label="Loading time entries">
        {(summary) => (
          <div className={styles.column}>
            <Panel>
              <div className={styles.dateNav}>
                <IconButton label="Previous day" icon={ChevronLeft} onClick={() => shiftDate(-1)} />
                <input
                  type="date"
                  aria-label="Day"
                  className={styles.dateInput}
                  value={date}
                  onChange={(event) => {
                    if (event.target.value) setDate(event.target.value);
                  }}
                />
                <IconButton label="Next day" icon={ChevronRight} onClick={() => shiftDate(1)} />
                {date !== todayLocalIso() && (
                  <Button variant="quiet" onClick={() => setDate(todayLocalIso())}>
                    Today
                  </Button>
                )}
              </div>
            </Panel>

            <Tabs
              label="Period"
              tabs={[
                {
                  value: 'day' as const,
                  label: 'Day',
                  content: (
                    <Period
                      title={formatDay(summary.date)}
                      day={summary.date}
                      empty="No time logged on this day"
                      entries={summary.dayEntries}
                      totals={summary.dayTotals}
                      workspaceId={workspace.id}
                    />
                  ),
                },
                {
                  value: 'week' as const,
                  label: 'Week',
                  content: (
                    <Period
                      title={`${formatDay(summary.weekStart)} to ${formatDay(summary.weekEnd)}`}
                      empty="No time logged in this week"
                      entries={summary.weekEntries}
                      totals={summary.weekTotals}
                      workspaceId={workspace.id}
                    />
                  ),
                },
              ]}
              value={period}
              onChange={setPeriod}
            />
          </div>
        )}
      </Loaded>
    </>
  );
}

const dayOf = (spent: TimeSpent) =>
  spent.kind === 'day' ? spent.day : todayLocalIso(new Date(spent.startedAt));

function Period({
  title,
  day,
  empty,
  entries,
  totals,
  workspaceId,
}: {
  title: string;
  /** When it is a single one. */
  day?: string;
  empty: string;
  entries: readonly TimeEntry[];
  totals: TimeTotalsBucket;
  workspaceId: string;
}) {
  return (
    <div className={styles.period}>
      <Panel
        title={title}
        flush
        action={<strong className={styles.amount}>{formatTracked(totals.totalSeconds)}</strong>}
      >
        {entries.length === 0 ? (
          <EmptyState title={empty} />
        ) : (
          <TimeEntryList label="Time entries" entries={entries} day={day} />
        )}
      </Panel>
      {entries.length > 0 && (
        <div className={styles.totalsGrid}>
          <TotalsPanel title="By ticket" bucket={totals} mode="ticket" workspaceId={workspaceId} />
          <TotalsPanel
            title="By project"
            bucket={totals}
            mode="project"
            workspaceId={workspaceId}
          />
        </div>
      )}
    </div>
  );
}

function TotalsPanel({
  title,
  bucket,
  mode,
  workspaceId,
}: {
  title: string;
  bucket: TimeTotalsBucket;
  mode: 'ticket' | 'project';
  workspaceId: string;
}) {
  const rows = mode === 'ticket' ? bucket.byTicket : bucket.byProject;
  return (
    <Panel title={title} flush>
      <table className={styles.totalsTable}>
        <thead>
          <tr>
            <th>{mode === 'ticket' ? 'Ticket' : 'Project'}</th>
            <th>Tracked</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const summaryPart = row.label.startsWith(`${row.key} — `)
              ? row.label.slice(row.key.length + 3)
              : null;
            return (
              <tr key={row.key}>
                <td>
                  {mode === 'ticket' ? (
                    <Link {...ticketLink(workspaceId, row.key)} className={styles.plainLink}>
                      <code className={styles.mono}>{row.key}</code>
                      {summaryPart ? ` — ${summaryPart}` : ''}
                    </Link>
                  ) : (
                    row.label
                  )}
                </td>
                <td>{formatTracked(row.seconds)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}
