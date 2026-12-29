import {
  listMachinesRoute,
  readToolUsageRoute,
  refreshToolUsageRoute,
  reviewToolNames,
  saveToolUsageSettingsRoute,
  type ToolUsageItem,
  type UsageRefreshMinutes,
} from '@eng/contracts';
import {
  Button,
  ButtonLink,
  EmptyState,
  List,
  ListRow,
  Notice,
  Panel,
  Select,
  StatusMark,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { RefreshCw } from 'lucide-react';
import { FixWithAgentButton } from '../agents/fix-with-agent-button';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { formatAgo, formatDayAndTime } from '../shared/format-time';
import { useWorkspace } from '../shell/workspace';
import { SettingsLayout } from './settings-layout';
import styles from './tool-usage-page.module.css';

const intervalOptions: readonly { value: `${UsageRefreshMinutes}`; label: string }[] = [
  { value: '15', label: 'Every 15 minutes' },
  { value: '30', label: 'Every 30 minutes' },
  { value: '60', label: 'Every hour' },
  { value: '0', label: 'Manual refresh only' },
];

export function ToolUsagePage() {
  const workspace = useWorkspace();
  const params = { workspaceId: workspace.id };
  const usageQuery = useQuery(hubQuery(readToolUsageRoute, { params }));
  const machinesQuery = useQuery(hubQuery(listMachinesRoute, { params }));
  const refresh = useHubMutation(refreshToolUsageRoute);
  const saveInterval = useHubMutation(saveToolUsageSettingsRoute);

  const machines = machinesQuery.data?.machines ?? [];

  return (
    <SettingsLayout
      title="Tool usage"
      section="usage"
      action={
        !workspace.archived &&
        machines.length > 0 && (
          <Button
            variant="main"
            icon={RefreshCw}
            pending={refresh.isPending}
            onClick={() => refresh.mutate({ params, body: {} })}
          >
            Refresh usage
          </Button>
        )
      }
    >
      {refresh.error && <Notice kind="error" title={refresh.error.message} />}
      {saveInterval.error && <Notice kind="error" title={saveInterval.error.message} />}

      <Loaded query={usageQuery} label="Loading tool usage">
        {(usage) => {
          const byMachine = new Map<
            string,
            { device: string; online: boolean | null; items: ToolUsageItem[] }
          >();
          for (const item of usage.items) {
            const group = byMachine.get(item.machineId) ?? {
              device: item.device,
              online: item.machineOnline,
              items: [],
            };
            group.items.push(item);
            byMachine.set(item.machineId, group);
          }

          return (
            <>
              <Panel title="Refresh schedule">
                <div className={styles.controls}>
                  <Select
                    label="Automatic refresh"
                    hint="Usage snapshots are cached in this workspace database so pages open at once."
                    value={String(usage.refreshMinutes) as `${UsageRefreshMinutes}`}
                    disabled={workspace.archived || saveInterval.isPending}
                    onChange={(value) =>
                      saveInterval.mutate({
                        params,
                        body: { refreshMinutes: Number(value) as UsageRefreshMinutes },
                      })
                    }
                    options={intervalOptions}
                  />
                  <span className={styles.checkedMeta}>
                    {usage.lastRefreshedAt
                      ? `Last checked ${formatAgo(usage.lastRefreshedAt)}`
                      : 'Not checked yet'}
                  </span>
                </div>
              </Panel>

              {machines.length === 0 ? (
                <Panel flush>
                  <EmptyState
                    title="No machines connected yet"
                    action={
                      !workspace.archived && (
                        <ButtonLink
                          variant="main"
                          link={<Link to="/w/$workspaceId/machines/add" params={params} />}
                        >
                          Add a machine
                        </ButtonLink>
                      )
                    }
                  >
                    Connect a machine first to detect Claude Code, Codex, Antigravity and other
                    harnesses and inspect their quota usage.
                  </EmptyState>
                </Panel>
              ) : byMachine.size === 0 ? (
                <Panel flush>
                  <EmptyState
                    title={refresh.isPending ? 'Checking coding tools' : 'No tool usage cached yet'}
                    action={
                      !workspace.archived && (
                        <Button
                          variant="main"
                          icon={RefreshCw}
                          pending={refresh.isPending}
                          onClick={() => refresh.mutate({ params, body: {} })}
                        >
                          Scan and check usage
                        </Button>
                      )
                    }
                  >
                    Press Refresh usage to detect installed coding tools on your machines and cache
                    their quota and session usage.
                  </EmptyState>
                </Panel>
              ) : (
                [...byMachine.entries()].map(([machineId, group]) => (
                  <Panel
                    key={machineId}
                    title={group.device}
                    flush
                    action={
                      !workspace.archived && (
                        <Button
                          icon={RefreshCw}
                          disabled={group.online === false}
                          pending={refresh.isPending}
                          onClick={() => refresh.mutate({ params, body: { machineId } })}
                        >
                          {group.online === false ? 'Offline' : 'Refresh machine'}
                        </Button>
                      )
                    }
                  >
                    <List label={`Detected coding tools on ${group.device}`}>
                      {group.items.map((item) => (
                        <UsageRow key={item.id} item={item} />
                      ))}
                    </List>
                  </Panel>
                ))
              )}
            </>
          );
        }}
      </Loaded>
    </SettingsLayout>
  );
}

function UsageRow({ item }: { item: ToolUsageItem }) {
  const toolLabel = reviewToolNames[item.tool];
  const detailParts: string[] = [];
  if (item.version) detailParts.push(`v${item.version}`);
  if (item.plan) detailParts.push(item.plan);
  if (item.summary) detailParts.push(item.summary);
  if (item.figuresFrom) detailParts.push(`Figures from ${formatAgo(item.figuresFrom)}`);
  else if (item.activity?.lastUsedAt) {
    detailParts.push(`Last active ${formatAgo(item.activity.lastUsedAt)}`);
  }

  return (
    <ListRow
      title={toolLabel}
      mark={<UsageStatusMark status={item.status} />}
      detail={detailParts.join(' · ')}
      meta={`Checked ${formatAgo(item.checkedAt)}`}
    >
      {(item.quotas.length > 0 || item.problem) && (
        <div className={styles.itemDetails}>
          {item.quotas.length > 0 && (
            <div className={styles.quotas}>
              {item.quotas.map((quota) => {
                const pct = quota.usedPercent;
                const meterState =
                  pct !== null && pct >= 100
                    ? 'limit_reached'
                    : pct !== null && pct >= 85
                      ? 'warning'
                      : 'ok';
                return (
                  <div key={quota.label} className={styles.quotaRow}>
                    <div className={styles.quotaHeader}>
                      <span className={styles.quotaLabel}>{quota.label}</span>
                      <span className={styles.quotaMeta}>
                        {pct !== null
                          ? `${Math.round(pct)}% used`
                          : 'Not known since it began again'}
                        {quota.remainingText ? ` (${quota.remainingText})` : ''}
                        {quota.resetsAt ? ` · Resets ${formatDayAndTime(quota.resetsAt)}` : ''}
                      </span>
                    </div>
                    {pct !== null && (
                      <div
                        className={styles.meterTrack}
                        role="progressbar"
                        aria-label={`${toolLabel} ${quota.label}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(pct)}
                      >
                        <div
                          className={styles.meterFill}
                          data-state={meterState}
                          style={{ width: `${Math.max(2, Math.min(100, pct))}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {item.problem && (
            <div className={styles.problemBox}>
              <p className={styles.checkedMeta}>{item.problem}</p>
              {item.status === 'unavailable' && (
                <div className={styles.actionsRow}>
                  <FixWithAgentButton
                    machine={{
                      id: item.machineId,
                      device: item.device,
                      online: item.machineOnline ?? true,
                    }}
                    toolName={toolLabel}
                    problem={item.problem}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </ListRow>
  );
}

function UsageStatusMark({ status }: { status: ToolUsageItem['status'] }) {
  switch (status) {
    case 'ok':
      return <StatusMark kind="success">Within its limits</StatusMark>;
    case 'warning':
      return <StatusMark kind="attention">High usage</StatusMark>;
    case 'limit_reached':
      return <StatusMark kind="failure">Limit reached</StatusMark>;
    case 'signed_out':
      return <StatusMark kind="attention">Not signed in</StatusMark>;
    case 'unavailable':
      return <StatusMark kind="attention">Could not be read</StatusMark>;
    case 'unknown':
      return <StatusMark kind="off">Not known</StatusMark>;
  }
}
