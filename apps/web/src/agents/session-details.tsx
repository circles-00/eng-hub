import {
  type Agent,
  type BackgroundShell,
  readShellOutputRoute,
  readSubagentRoute,
  type SessionDetails as SessionDetailsData,
  type SessionTelemetry,
  type SubagentSummary,
  stopShellRoute,
} from '@eng/contracts';
import { Button, ConfirmDialog, Dialog, EmptyState, Notice } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  LoaderCircle,
  RotateCw,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { callHub } from '../hub/call-hub';
import { useHubMutation } from '../hub/queries';
import { ConversationItems, ConversationPlaceholder } from './conversation-view';
import styles from './session-details.module.css';
import { usePhone } from './use-phone';

interface SessionDetailsProps {
  workspaceId: string;
  agent: Agent;
  details: SessionDetailsData | undefined;
  canEdit: boolean;
}

/**
 * Shows live session telemetry (turn time, tokens, context window), background shells, and
 * subagents. Renders nothing when none of these are present so quiet sessions stay uncluttered.
 */
export function SessionDetails({ workspaceId, agent, details, canEdit }: SessionDetailsProps) {
  const isPhone = usePhone();
  const [shellsOpen, setShellsOpen] = useState(() => !isPhone);
  const [subagentsOpen, setSubagentsOpen] = useState(() => !isPhone);
  const [stopping, setStopping] = useState<BackgroundShell>();
  const [viewing, setViewing] = useState<SubagentSummary>();

  const shells = details?.shells ?? [];
  const subagents = details?.subagents ?? [];
  const telemetry = details?.telemetry;

  const isWorking = agent.state === 'working';
  const hasActiveTimers =
    (isWorking && Boolean(telemetry?.turnStartedAt)) ||
    shells.some((shell) => shell.state === 'running' && Boolean(shell.startedAt)) ||
    subagents.some((sub) => sub.state === 'working' && Boolean(sub.startedAt));
  const now = useNow(hasActiveTimers);

  const hasTelemetry = Boolean(
    telemetry &&
      ((isWorking && telemetry.turnStartedAt) ||
        telemetry.lastTurnMs !== null ||
        telemetry.tokens !== null ||
        telemetry.context !== null),
  );
  const hasGroups = shells.length > 0 || subagents.length > 0;

  const stopMutation = useHubMutation(stopShellRoute, () => setStopping(undefined));

  if (!hasTelemetry && !hasGroups) return null;

  const runningShells = shells.filter((shell) => shell.state === 'running').length;
  const workingSubagents = subagents.filter((sub) => sub.state === 'working').length;

  return (
    <section className={styles.bar} aria-label="Session details">
      <div className={styles.summary}>
        <div className={styles.telemetry}>
          {telemetry && <TelemetryItems telemetry={telemetry} isWorking={isWorking} now={now} />}
        </div>
        {hasGroups && (
          <div className={styles.toggles}>
            {shells.length > 0 && (
              <button
                type="button"
                className={styles.toggle}
                aria-expanded={shellsOpen}
                onClick={() => setShellsOpen((open) => !open)}
              >
                <Terminal size={16} aria-hidden />
                Background shells ({shells.length})
                {runningShells > 0 && ` · ${runningShells} running`}
                {shellsOpen ? (
                  <ChevronDown size={16} aria-hidden />
                ) : (
                  <ChevronRight size={16} aria-hidden />
                )}
              </button>
            )}
            {subagents.length > 0 && (
              <button
                type="button"
                className={styles.toggle}
                aria-expanded={subagentsOpen}
                onClick={() => setSubagentsOpen((open) => !open)}
              >
                <Bot size={16} aria-hidden />
                Subagents ({subagents.length})
                {workingSubagents > 0 && ` · ${workingSubagents} working`}
                {subagentsOpen ? (
                  <ChevronDown size={16} aria-hidden />
                ) : (
                  <ChevronRight size={16} aria-hidden />
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {((shells.length > 0 && shellsOpen) || (subagents.length > 0 && subagentsOpen)) && (
        <div className={styles.drawer}>
          {shells.length > 0 && shellsOpen && (
            <div className={styles.group}>
              <div className={styles.groupHead}>
                <span>Background shells</span>
              </div>
              <ul className={styles.rows} aria-label="Background shells">
                {shells.map((shell) => (
                  <ShellRow
                    key={shell.id}
                    workspaceId={workspaceId}
                    agentId={agent.id}
                    shell={shell}
                    now={now}
                    canEdit={canEdit}
                    onStop={() => {
                      stopMutation.reset();
                      setStopping(shell);
                    }}
                  />
                ))}
              </ul>
            </div>
          )}

          {subagents.length > 0 && subagentsOpen && (
            <div className={styles.group}>
              <div className={styles.groupHead}>
                <span>Subagents</span>
              </div>
              <ul className={styles.rows} aria-label="Subagents">
                {subagents.map((subagent) => (
                  <SubagentRow
                    key={subagent.id}
                    subagent={subagent}
                    now={now}
                    onOpen={() => setViewing(subagent)}
                  />
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {stopping && (
        <ConfirmDialog
          title="Stop this background shell?"
          open
          onOpenChange={(open) => !open && setStopping(undefined)}
          confirm={{ label: 'Stop shell', icon: Square, danger: true }}
          pending={stopMutation.isPending}
          problem={stopMutation.error?.message}
          onConfirm={() =>
            stopMutation.mutate({
              params: { workspaceId, agentId: agent.id, shellId: stopping.id },
            })
          }
        >
          <p>
            Stop <code>{stopping.command}</code> on {agent.device}? Anything it is still running
            will end at once and cannot be resumed.
          </p>
        </ConfirmDialog>
      )}

      {viewing && (
        <SubagentDialog
          workspaceId={workspaceId}
          agentId={agent.id}
          subagent={viewing}
          onClose={() => setViewing(undefined)}
        />
      )}
    </section>
  );
}

function TelemetryItems({
  telemetry,
  isWorking,
  now,
}: {
  telemetry: SessionTelemetry;
  isWorking: boolean;
  now: number;
}) {
  const elapsedMs =
    isWorking && telemetry.turnStartedAt
      ? Math.max(0, now - Date.parse(telemetry.turnStartedAt))
      : null;
  const contextPctLeft =
    telemetry.context?.limit && telemetry.context.limit > 0
      ? Math.max(0, Math.round((1 - telemetry.context.used / telemetry.context.limit) * 100))
      : null;

  return (
    <>
      {elapsedMs !== null ? (
        <span className={styles.metric}>
          <Clock size={16} aria-hidden />
          Turn {formatDuration(elapsedMs)}
        </span>
      ) : telemetry.lastTurnMs !== null ? (
        <span className={styles.metric}>
          <Clock size={16} aria-hidden />
          Last turn {formatDuration(telemetry.lastTurnMs)}
        </span>
      ) : null}

      {telemetry.tokens && (
        <span className={styles.metric}>
          Tokens {formatCount(telemetry.tokens.input)} in · {formatCount(telemetry.tokens.output)}{' '}
          out
          {telemetry.tokens.cached !== null && ` · ${formatCount(telemetry.tokens.cached)} cached`}
        </span>
      )}

      {telemetry.context && (
        <span
          className={styles.metric}
          data-warn={contextPctLeft !== null && contextPctLeft <= 15 ? true : undefined}
        >
          Context {formatCount(telemetry.context.used)}
          {telemetry.context.limit !== null && (
            <>
              {' '}
              / {formatCount(telemetry.context.limit)} ({contextPctLeft}% left)
            </>
          )}
        </span>
      )}
    </>
  );
}

const shellStates = {
  running: { icon: LoaderCircle, label: 'Running', spin: true },
  done: { icon: Check, label: 'Done', spin: false },
  failed: { icon: X, label: 'Failed', spin: false },
  stopped: { icon: Square, label: 'Stopped', spin: false },
};

function ShellRow({
  workspaceId,
  agentId,
  shell,
  now,
  canEdit,
  onStop,
}: {
  workspaceId: string;
  agentId: string;
  shell: BackgroundShell;
  now: number;
  canEdit: boolean;
  onStop: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { icon: Icon, label, spin } = shellStates[shell.state];
  const durationMs =
    shell.state === 'running' && shell.startedAt
      ? Math.max(0, now - Date.parse(shell.startedAt))
      : shell.durationMs;

  const liveQuery = useQuery({
    queryKey: [readShellOutputRoute.path, workspaceId, agentId, shell.id],
    queryFn: ({ signal }) =>
      callHub(
        readShellOutputRoute,
        { params: { workspaceId, agentId, shellId: shell.id } },
        signal,
      ),
    enabled: expanded && shell.hasLiveOutput,
    refetchInterval: expanded && shell.hasLiveOutput && shell.state === 'running' ? 3_000 : false,
  });

  const shownOutput = liveQuery.data?.output ?? shell.output;
  const isCut = liveQuery.data?.cut ?? false;

  return (
    <li className={styles.row}>
      <div className={styles.rowTop}>
        <div className={styles.rowMain}>
          <span className={styles.state} data-state={shell.state}>
            <Icon size={16} className={spin ? styles.spin : undefined} aria-hidden />
            {label}
          </span>
          <code className={styles.command} title={shell.command}>
            {shell.command}
          </code>
          {shell.description && <span className={styles.meta}>{shell.description}</span>}
          <span className={styles.meta}>
            {durationMs !== null && <span>{formatDuration(durationMs)}</span>}
            {shell.exitCode !== null && (
              <span className={shell.exitCode !== 0 ? styles.exitFailed : undefined}>
                Exit {shell.exitCode}
              </span>
            )}
          </span>
        </div>
        <div className={styles.rowActions}>
          <Button
            variant="quiet"
            icon={expanded ? ChevronDown : ChevronRight}
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            Output
          </Button>
          {shell.state === 'running' && shell.canStop && canEdit && (
            <Button variant="danger" icon={Square} onClick={onStop}>
              Stop
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className={styles.body}>
          {liveQuery.error && <Notice kind="error" title={liveQuery.error.message} />}
          {shownOutput ? (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable output region must be keyboard reachable.
            <pre className={styles.output} tabIndex={0}>
              {shownOutput}
            </pre>
          ) : (
            <p className={styles.note}>
              {liveQuery.isPending
                ? 'Reading output…'
                : shell.state === 'running'
                  ? 'No output yet.'
                  : 'No output recorded.'}
            </p>
          )}
          <div className={styles.rowActions}>
            {shell.hasLiveOutput && (
              <Button
                variant="quiet"
                icon={RotateCw}
                pending={liveQuery.isFetching}
                onClick={() => void liveQuery.refetch()}
              >
                Refresh output
              </Button>
            )}
            {isCut && <span className={styles.note}>Showing the latest 64 KB.</span>}
          </div>
        </div>
      )}
    </li>
  );
}

const subagentStates = {
  working: { icon: LoaderCircle, label: 'Working', spin: true },
  done: { icon: Check, label: 'Done', spin: false },
  failed: { icon: X, label: 'Failed', spin: false },
  stopped: { icon: Square, label: 'Stopped', spin: false },
};

function SubagentRow({
  subagent,
  now,
  onOpen,
}: {
  subagent: SubagentSummary;
  now: number;
  onOpen: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { icon: Icon, label, spin } = subagentStates[subagent.state];
  const durationMs =
    subagent.state === 'working' && subagent.startedAt
      ? Math.max(0, now - Date.parse(subagent.startedAt))
      : subagent.durationMs;
  const hasInlineDetails = Boolean(
    subagent.prompt || subagent.recentSteps.length > 0 || subagent.result,
  );

  return (
    <li className={styles.row}>
      <div className={styles.rowTop}>
        <div className={styles.rowMain}>
          <span className={styles.state} data-state={subagent.state}>
            <Icon size={16} className={spin ? styles.spin : undefined} aria-hidden />
            {label}
          </span>
          <span className={styles.title}>{subagent.title}</span>
          <span className={styles.meta}>
            {subagent.role && <span>{subagent.role}</span>}
            {subagent.stepCount > 0 && (
              <span>
                {subagent.stepCount} {subagent.stepCount === 1 ? 'step' : 'steps'}
              </span>
            )}
            {durationMs !== null && <span>{formatDuration(durationMs)}</span>}
          </span>
        </div>
        <div className={styles.rowActions}>
          {hasInlineDetails && (
            <Button
              variant="quiet"
              icon={expanded ? ChevronDown : ChevronRight}
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
            >
              Details
            </Button>
          )}
          {subagent.hasConversation && (
            <Button icon={ExternalLink} onClick={onOpen}>
              Open conversation
            </Button>
          )}
        </div>
      </div>

      {expanded && hasInlineDetails && (
        <div className={styles.body}>
          {subagent.recentSteps.length > 0 && (
            <ul className={styles.steps} aria-label="Recent steps">
              {subagent.recentSteps.map((step, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: step titles can repeat.
                <li key={index}>{step}</li>
              ))}
            </ul>
          )}
          {subagent.result && (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable result region must be keyboard reachable.
            <pre className={styles.output} tabIndex={0}>
              {subagent.result}
            </pre>
          )}
          {!subagent.result && subagent.prompt && (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable prompt region must be keyboard reachable.
            <pre className={styles.output} tabIndex={0}>
              {subagent.prompt}
            </pre>
          )}
        </div>
      )}
    </li>
  );
}

function SubagentDialog({
  workspaceId,
  agentId,
  subagent,
  onClose,
}: {
  workspaceId: string;
  agentId: string;
  subagent: SubagentSummary;
  onClose: () => void;
}) {
  const now = useNow(subagent.state === 'working');
  const query = useQuery({
    queryKey: [readSubagentRoute.path, workspaceId, agentId, subagent.id],
    queryFn: ({ signal }) =>
      callHub(
        readSubagentRoute,
        { params: { workspaceId, agentId, subagentId: subagent.id } },
        signal,
      ),
    refetchInterval: subagent.state === 'working' ? 3_000 : false,
  });

  return (
    <Dialog
      title={subagent.title}
      {...(subagent.role ? { description: subagent.role } : {})}
      open
      onOpenChange={(open) => !open && onClose()}
    >
      <div className={styles.transcript}>
        {query.data?.telemetry && (
          <div className={styles.telemetry}>
            <TelemetryItems
              telemetry={query.data.telemetry}
              isWorking={subagent.state === 'working'}
              now={now}
            />
          </div>
        )}
        {query.isPending ? (
          <ConversationPlaceholder />
        ) : query.error ? (
          <Notice
            kind="error"
            title={query.error.message}
            action={
              <Button icon={RotateCw} onClick={() => void query.refetch()}>
                Try again
              </Button>
            }
          />
        ) : query.data.items.length === 0 ? (
          <EmptyState title="No messages yet">
            This subagent has not written to its conversation yet.
          </EmptyState>
        ) : (
          <ConversationItems items={query.data.items} prefix={`sub/${agentId}/${subagent.id}`} />
        )}
      </div>
    </Dialog>
  );
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) {
    if (ms < 10_000 && ms >= 100) {
      return `${(ms / 1000).toFixed(1)}s`;
    }
    return `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
}

function formatCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}
