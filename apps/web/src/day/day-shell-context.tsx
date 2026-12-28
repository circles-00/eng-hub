import {
  type RunningTimer,
  readRunningTimerRoute,
  type StoppedTimerNotice,
  startTimerRoute,
  stopRunningTimerRoute,
} from '@eng/contracts';
import { Button, Notice } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Play, Plus, Square } from 'lucide-react';
import { createContext, type ReactNode, use, useEffect, useEffectEvent, useState } from 'react';
import { hubQuery, useHubMutation } from '../hub/queries';
import { useWorkspace } from '../shell/workspace';
import styles from './day.module.css';
import { formatElapsed, formatTracked } from './format-duration';
import { QuickAddDialog } from './quick-add-dialog';
import { ticketLink } from './ticket-link';

interface TimedTicket {
  ticketKey: string;
  ticketSummary?: string | undefined;
  /** Which Jira site it is on, when that is known. */
  connectionId?: string | undefined;
}

interface DayShellValue {
  timer: RunningTimer | null;
  isBusy: boolean;
  startTimer(ticket: TimedTicket): void;
  stopTimer(): void;
  openQuickAdd(ticketKey?: string): void;
  stoppedNotice: string | null;
  dismissStoppedNotice(): void;
}

const DayShellContext = createContext<DayShellValue | null>(null);

export function useDayShell(): DayShellValue {
  const value = use(DayShellContext);
  if (!value) throw new Error('useDayShell must be used inside DayShellProvider');
  return value;
}

export function DayShellProvider({ children }: { children: ReactNode }) {
  const workspace = useWorkspace();
  const timerQuery = useQuery({
    ...hubQuery(readRunningTimerRoute, {}),
    refetchInterval: 30_000,
  });
  const [stoppedNotice, setStoppedNotice] = useState<string | null>(null);
  const [quickAdd, setQuickAdd] = useState<{ open: true; ticketKey?: string } | null>(null);

  const startMutation = useHubMutation(startTimerRoute, ({ timer, stopped }) => {
    if (stopped) {
      setStoppedNotice(describeStopped(stopped, timer));
    } else {
      setStoppedNotice(null);
    }
  });

  const stopMutation = useHubMutation(stopRunningTimerRoute, ({ stopped }) => {
    if (stopped) {
      setStoppedNotice(describeStopped(stopped));
    }
  });

  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (workspace.archived || workspace.damaged) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      setQuickAdd({ open: true });
    }
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleShortcut(event);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const value: DayShellValue = {
    timer: timerQuery.data?.timer ?? null,
    isBusy: startMutation.isPending || stopMutation.isPending,
    startTimer(ticket) {
      startMutation.mutate({
        params: { workspaceId: workspace.id },
        body: { ...ticket, ticketSummary: ticket.ticketSummary?.slice(0, 300) },
      });
    },
    stopTimer() {
      stopMutation.mutate({});
    },
    openQuickAdd(ticketKey) {
      if (workspace.archived || workspace.damaged) return;
      setQuickAdd(ticketKey ? { open: true, ticketKey } : { open: true });
    },
    stoppedNotice,
    dismissStoppedNotice: () => setStoppedNotice(null),
  };

  return (
    <DayShellContext value={value}>
      {children}
      {quickAdd && (
        <QuickAddDialog
          workspaceId={workspace.id}
          initialTicketKey={quickAdd.ticketKey}
          onClose={() => setQuickAdd(null)}
        />
      )}
    </DayShellContext>
  );
}

/** Shown in the shell status slot (desktop PageHeader and mobile topbar). */
export function DayShellStatus() {
  const workspace = useWorkspace();
  const { timer, stopTimer, openQuickAdd, isBusy } = useDayShell();
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!timer) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [timer]);

  const elapsed = timer ? Math.max(0, Math.floor((now - Date.parse(timer.startedAt)) / 1_000)) : 0;
  const canAdd = !workspace.archived && !workspace.damaged;

  if (!canAdd && !timer) return null;

  return (
    <div className={styles.statusBar}>
      {canAdd && (
        <button
          type="button"
          className={styles.quickAddTrigger}
          aria-label="Quick add"
          title="Quick add blocker, risk, or waiting-on (⌘K)"
          onClick={() => openQuickAdd()}
        >
          <Plus size={16} aria-hidden />
          <span className={styles.quickAddLabel}>Quick add</span>
          <span className={styles.shortcut} aria-hidden>
            ⌘K
          </span>
        </button>
      )}
      {timer && (
        <fieldset className={styles.timerGroup} aria-label="Running timer">
          <Link
            {...ticketLink(timer.workspaceId, timer.ticketKey, timer.connectionId)}
            className={styles.timerLink}
            title={`Open ${timer.ticketKey} in ${timer.workspaceName}`}
          >
            <span className={styles.timerDot} aria-hidden />
            <span className={styles.timerTicket}>{timer.ticketKey}</span>
            <span>{formatElapsed(elapsed)}</span>
          </Link>
          <button
            type="button"
            className={styles.timerStop}
            disabled={isBusy}
            aria-label={`Stop timer on ${timer.ticketKey}`}
            title="Stop timer"
            onClick={stopTimer}
          >
            <Square size={14} aria-hidden />
          </button>
        </fieldset>
      )}
    </div>
  );
}

export function StoppedTimerBanner() {
  const { stoppedNotice, dismissStoppedNotice } = useDayShell();
  if (!stoppedNotice) return null;
  return (
    <Notice kind="info" title={stoppedNotice}>
      <Button variant="quiet" onClick={dismissStoppedNotice}>
        Dismiss
      </Button>
    </Notice>
  );
}

/** One-tap Start/Stop timer control with no confirmation dialog (DY-3). */
export function TimerToggleButton({
  ticketKey,
  ticketSummary,
  connectionId,
  main = false,
}: TimedTicket & { main?: boolean }) {
  const workspace = useWorkspace();
  const { timer, startTimer, stopTimer, isBusy } = useDayShell();
  if (workspace.archived) return null;

  const isSameSite = !connectionId || !timer?.connectionId || timer.connectionId === connectionId;
  const isRunningHere =
    timer?.workspaceId === workspace.id && timer.ticketKey === ticketKey && isSameSite;
  const variant = main ? 'main' : 'normal';

  return isRunningHere ? (
    <Button
      variant={variant}
      icon={Square}
      disabled={isBusy}
      aria-label={`Stop timer for ${ticketKey}`}
      onClick={stopTimer}
    >
      Stop timer
    </Button>
  ) : (
    <Button
      variant={variant}
      icon={Play}
      disabled={isBusy}
      aria-label={`Start timer for ${ticketKey}`}
      onClick={() => startTimer({ ticketKey, ticketSummary, connectionId })}
    >
      Start timer
    </Button>
  );
}

function describeStopped(
  { workspaceId, workspaceName, entry }: StoppedTimerNotice,
  started?: RunningTimer,
) {
  const now = started ? ` Now timing ${started.ticketKey}.` : '';
  if (!entry) {
    return `${workspaceName} can’t be opened. Its timer is stopped, and the time is kept for when the workspace is back.${now}`;
  }
  const where = started?.workspaceId === workspaceId ? '' : ` in ${workspaceName}`;
  return `Stopped timer on ${entry.ticketKey}${where} (${formatTracked(entry.durationSeconds)}).${now}`;
}
