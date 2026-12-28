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

interface DayShellValue {
  timer: RunningTimer | null;
  isBusy: boolean;
  startTimer(ticketKey: string, ticketSummary?: string): void;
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
      setStoppedNotice(
        `Stopped timer on ${stopped.ticketKey} in ${stopped.workspaceName} (${formatTracked(stopped.durationSeconds)}).`,
      );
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
    startTimer(ticketKey, ticketSummary) {
      startMutation.mutate({
        params: { workspaceId: workspace.id },
        body: { ticketKey, ...(ticketSummary ? { ticketSummary } : {}) },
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
      {!workspace.archived && !workspace.damaged && (
        <button
          type="button"
          className={styles.mobileQuickAdd}
          onClick={() => setQuickAdd({ open: true })}
        >
          <Plus size={18} aria-hidden />
          <span>Quick add</span>
        </button>
      )}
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
  const showDesktopQuickAdd = !workspace.archived && !workspace.damaged;

  if (!showDesktopQuickAdd && !timer) return null;

  return (
    <div
      className={timer ? styles.statusBar : `${styles.statusBar} ${styles.statusBarDesktopOnly}`}
    >
      {showDesktopQuickAdd && (
        <button
          type="button"
          className={styles.quickAddTrigger}
          title="Quick add blocker, risk, or waiting-on (⌘K)"
          onClick={() => openQuickAdd()}
        >
          <Plus size={16} aria-hidden />
          <span>Quick add</span>
          <span className={styles.shortcut} aria-hidden>
            ⌘K
          </span>
        </button>
      )}
      {timer && (
        <fieldset className={styles.timerGroup} aria-label="Running timer">
          <Link
            to="/w/$workspaceId/tickets/$ticketKey"
            params={{ workspaceId: timer.workspaceId, ticketKey: timer.ticketKey }}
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
  main = false,
}: {
  ticketKey: string;
  ticketSummary?: string | undefined;
  main?: boolean;
}) {
  const workspace = useWorkspace();
  const { timer, startTimer, stopTimer, isBusy } = useDayShell();
  if (workspace.archived) return null;

  const isRunningHere = timer?.workspaceId === workspace.id && timer?.ticketKey === ticketKey;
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
      onClick={() => startTimer(ticketKey, ticketSummary)}
    >
      Start timer
    </Button>
  );
}

function describeStopped(stopped: StoppedTimerNotice, started: RunningTimer): string {
  const duration = formatTracked(stopped.durationSeconds);
  if (stopped.workspaceId !== started.workspaceId) {
    return `Stopped timer on ${stopped.ticketKey} in ${stopped.workspaceName} (${duration}). Now timing ${started.ticketKey}.`;
  }
  return `Stopped timer on ${stopped.ticketKey} (${duration}). Now timing ${started.ticketKey}.`;
}
