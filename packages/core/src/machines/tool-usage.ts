import {
  type FoundTool,
  type ReviewTool,
  reviewToolNames,
  type ToolUsageActivity,
  type ToolUsageItem,
  type ToolUsageQuota,
  type ToolUsageResponse,
  type ToolUsageSettings,
  type ToolUsageStatus,
  type UsageRefreshMinutes,
} from '@eng/contracts';
import type { Clock } from '../ports/clock';
import type { StoredMachine, StoredToolUsageRecord } from '../ports/records';
import type { ReviewTools } from '../ports/review-engine';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result } from '../result';
import { placeOnMachine } from './machines';
import { noSuchMachine } from './problems';

const settingsId = 'settings';
const defaultRefreshMinutes: UsageRefreshMinutes = 30;

export interface ToolUsageServices {
  clock: Clock;
  reviewTools: ReviewTools;
  isOnline: (machine: StoredMachine) => boolean | null;
}

export function readToolUsage(
  workspace: WorkspaceContext,
  services: Pick<ToolUsageServices, 'isOnline' | 'clock'>,
): ToolUsageResponse {
  const now = services.clock.now().toISOString();
  const refreshMinutes = readRefreshMinutes(workspace);
  const machinesById = new Map(workspace.machines.list().map((machine) => [machine.id, machine]));

  const cachedByKey = new Map<string, ToolUsageItem>();
  for (const record of workspace.toolUsage.list()) {
    if (record.kind === 'snapshot') {
      const { kind: _, ...item } = record;
      cachedByKey.set(item.id, item);
    }
  }

  const items: ToolUsageItem[] = [];
  for (const machine of machinesById.values()) {
    const online = services.isOnline(machine);
    for (const found of machine.tools?.found ?? []) {
      const key = `${machine.id}:${found.tool}`;
      const cached = cachedByKey.get(key);
      if (cached) {
        items.push({ ...asOf(cached, now), device: machine.device, machineOnline: online });
      } else if (found.path !== null) {
        items.push(
          fallbackFromSurvey(
            machine,
            online,
            found,
            machine.tools?.at ?? new Date(0).toISOString(),
          ),
        );
      }
    }
  }

  // Also keep cached items for machines whose `machine.tools` wasn't saved yet if snapshot exists.
  for (const [key, cached] of cachedByKey) {
    if (!machinesById.has(cached.machineId)) continue;
    if (items.some((existing) => existing.id === key)) continue;
    const machine = machinesById.get(cached.machineId);
    if (!machine) continue;
    items.push({
      ...asOf(cached, now),
      device: machine.device,
      machineOnline: services.isOnline(machine),
    });
  }

  let lastRefreshedAt: string | null = null;
  for (const item of items) {
    if (!lastRefreshedAt || item.checkedAt > lastRefreshedAt) {
      lastRefreshedAt = item.checkedAt;
    }
  }

  return { refreshMinutes, lastRefreshedAt, items };
}

/** A window that has begun again since holds other figures by now, and nobody has seen them. */
function asOf(item: ToolUsageItem, now: string): ToolUsageItem {
  const quotas = item.quotas.map((quota) =>
    quota.resetsAt !== null && quota.resetsAt <= now
      ? { ...quota, usedPercent: null, remainingText: null, resetsAt: null }
      : quota,
  );
  const isRated = ['ok', 'warning', 'limit_reached', 'unknown'].includes(item.status);
  return { ...item, quotas, status: isRated ? statusOf(quotas) : item.status };
}

function statusOf(quotas: readonly ToolUsageQuota[]): ToolUsageStatus {
  const known = quotas.flatMap(({ usedPercent }) => (usedPercent === null ? [] : [usedPercent]));
  if (known.length === 0) return 'unknown';
  const highest = Math.max(...known);
  return highest >= 100 ? 'limit_reached' : highest >= 85 ? 'warning' : 'ok';
}

export function saveToolUsageSettings(
  workspace: WorkspaceContext,
  settings: ToolUsageSettings,
): Result<ToolUsageSettings> {
  workspace.toolUsage.save({
    id: settingsId,
    kind: 'settings',
    refreshMinutes: settings.refreshMinutes,
  });
  return done(settings);
}

export async function refreshToolUsage(
  workspace: WorkspaceContext,
  services: ToolUsageServices,
  filter?: { machineId?: string | undefined; tool?: ReviewTool | undefined },
  recordAudit = true,
): Promise<Result<ToolUsageResponse>> {
  if (filter?.machineId && !workspace.machines.find(filter.machineId)) {
    return noSuchMachine();
  }
  const allMachines = workspace.machines
    .list()
    .filter((machine) => !filter?.machineId || machine.id === filter.machineId);

  const nowIso = services.clock.now().toISOString();

  await Promise.all(
    allMachines.map(async (machine) => {
      const online = services.isOnline(machine);
      if (online === false) return;
      const { claudeFolder } = placeOnMachine(workspace, machine);
      const foundResult = await services.reviewTools.find(machine, { claudeFolder });
      if (!foundResult.ok) return;

      const probeResult = await services.reviewTools.probeUsage?.(machine, { claudeFolder });
      const probeText = probeResult?.ok ? probeResult.value : '';
      const parsedProbe = parseProbeSections(probeText);

      // It may have been changed or removed while its tools were asked.
      const current = workspace.machines.find(machine.id);
      if (!current) return;
      workspace.atomically(() => {
        workspace.machines.save({ ...current, tools: { at: nowIso, found: foundResult.value } });
        for (const found of foundResult.value) {
          if (filter?.tool && found.tool !== filter.tool) continue;
          if (!found.path) {
            workspace.toolUsage.remove(`${machine.id}:${found.tool}`);
            continue;
          }
          const snapshot = buildUsageSnapshot({
            machine,
            online,
            found,
            checkedAt: nowIso,
            probe: parsedProbe,
          });
          const stored: StoredToolUsageRecord = { ...snapshot, kind: 'snapshot' };
          workspace.toolUsage.save(stored);
        }
      });
    }),
  );

  if (recordAudit && allMachines.length > 0) {
    const subject = filter?.tool
      ? `${reviewToolNames[filter.tool]} on ${allMachines.map((m) => m.device).join(', ')}`
      : allMachines.map((m) => m.device).join(', ');
    workspace.audit.record('tool_usage_checked', subject);
  }

  return done(readToolUsage(workspace, services));
}

/** Also when nothing came of it, so that a machine with a problem is not asked each minute. */
const lastTried = new WeakMap<WorkspaceContext, number>();

export async function refreshDueToolUsage(
  workspace: WorkspaceContext,
  services: ToolUsageServices,
): Promise<void> {
  const refreshMinutes = readRefreshMinutes(workspace);
  if (refreshMinutes === 0) return;
  const now = services.clock.now().getTime();
  const { lastRefreshedAt } = readToolUsage(workspace, services);
  const last = Math.max(
    lastRefreshedAt ? Date.parse(lastRefreshedAt) : 0,
    lastTried.get(workspace) ?? 0,
  );
  if (now - last < refreshMinutes * 60_000) return;
  lastTried.set(workspace, now);
  await refreshToolUsage(workspace, services, undefined, false);
}

function readRefreshMinutes(workspace: WorkspaceContext): UsageRefreshMinutes {
  const record = workspace.toolUsage.find(settingsId);
  return record?.kind === 'settings' ? record.refreshMinutes : defaultRefreshMinutes;
}

interface ParsedProbe {
  agyRaw: string;
  agyExit: number | null;
  codexSessions: number;
  codexLastAt: string | null;
  codexLimitsAt: string | null;
  codexRateLimits: Record<string, unknown> | null;
  codexTokens: number | null;
  claudeSessions: number;
  claudeLastAt: string | null;
  claudeRecentTokens: number | null;
}

function parseProbeSections(text: string): ParsedProbe {
  const agyBlock = between(text, '===AGY===\n', '===CODEX===\n');
  const codexBlock = between(text, '===CODEX===\n', '===CLAUDE===\n');
  const claudeBlock = between(text, '===CLAUDE===\n', '===END===');

  const agyExitMatch = /===AGY_EXIT:(\d+)===/.exec(agyBlock);
  const agyExit = agyExitMatch ? Number(agyExitMatch[1]) : null;
  const agyRaw = agyBlock.replace(/\n?===AGY_EXIT:\d+===\s*$/, '').trim();

  const codexSessions = Number(/SESSIONS:(\d+)/.exec(codexBlock)?.[1] ?? 0);
  const codexLastAt = /^LAST_AT:(\S+)/m.exec(codexBlock)?.[1] ?? null;
  const codexLimitsAt = normalizeResetTimestamp(/LIMITS_AT:(\S+)/.exec(codexBlock)?.[1]);
  const rateLimitsLine = /"rate_limits":(\{.+\})/.exec(codexBlock)?.[1];
  const codexRateLimits = rateLimitsLine ? safeJsonObject(rateLimitsLine) : null;
  const tokensLine = /"total_token_usage":(\{[^}]+\})/.exec(codexBlock)?.[1];
  const tokensObj = tokensLine ? safeJsonObject(tokensLine) : null;
  const codexTokens =
    typeof tokensObj?.total_tokens === 'number'
      ? tokensObj.total_tokens
      : typeof tokensObj?.input_tokens === 'number'
        ? tokensObj.input_tokens +
          (typeof tokensObj.output_tokens === 'number' ? tokensObj.output_tokens : 0)
        : null;

  const claudeSessions = Number(/SESSIONS:(\d+)/.exec(claudeBlock)?.[1] ?? 0);
  const claudeLastAt = /LAST_AT:(\S+)/.exec(claudeBlock)?.[1] ?? null;
  const jsonStart = claudeBlock.indexOf('{');
  const statsObj = jsonStart >= 0 ? safeJsonObject(claudeBlock.slice(jsonStart)) : null;
  const claudeRecentTokens = extractClaudeStatsTokens(statsObj);

  return {
    agyRaw,
    agyExit,
    codexSessions,
    codexLastAt,
    codexLimitsAt,
    codexRateLimits,
    codexTokens,
    claudeSessions,
    claudeLastAt,
    claudeRecentTokens,
  };
}

function buildUsageSnapshot(options: {
  machine: StoredMachine;
  online: boolean | null;
  found: FoundTool;
  checkedAt: string;
  probe: ParsedProbe;
}): ToolUsageItem {
  const { machine, online, found, checkedAt, probe } = options;
  const base = {
    id: `${machine.id}:${found.tool}`,
    machineId: machine.id,
    device: machine.device,
    machineOnline: online,
    tool: found.tool,
    installed: found.path !== null,
    path: found.path,
    version: found.version,
    signedIn: found.signedIn,
    checkedAt,
    figuresFrom: null,
  };

  if (found.signedIn === false) {
    return {
      ...base,
      status: 'signed_out',
      plan: null,
      summary: `Not signed in on ${machine.device}.`,
      quotas: [],
      activity: null,
      problem:
        found.problem ?? `${reviewToolNames[found.tool]} is not signed in on ${machine.device}.`,
    };
  }

  if (found.tool === 'agy') {
    const parsedAgy = parseAgyUsage(probe.agyRaw, probe.agyExit, machine.device);
    return { ...base, ...parsedAgy };
  }

  if (found.tool === 'codex') {
    const parsedCodex = parseCodexUsage(probe);
    return { ...base, ...parsedCodex, problem: null };
  }

  if (found.tool === 'claude') {
    const activity: ToolUsageActivity = {
      sessionsCount: probe.claudeSessions,
      recentTokens: probe.claudeRecentTokens,
      lastUsedAt: probe.claudeLastAt,
    };
    return {
      ...base,
      status: 'unknown',
      plan: null,
      summary: 'Its limits are not known here. Claude shows them with /usage in a session.',
      quotas: [],
      activity,
      problem: null,
    };
  }

  return fallbackFromSurvey(machine, online, found, checkedAt);
}

function parseAgyUsage(
  raw: string,
  exitCode: number | null,
  device: string,
): Pick<ToolUsageItem, 'status' | 'plan' | 'summary' | 'quotas' | 'activity' | 'problem'> {
  const nothing = { plan: null, quotas: [], activity: null, problem: null };
  if (exitCode === null) {
    return { ...nothing, status: 'unknown', summary: 'Its usage could not be asked for.' };
  }
  if (exitCode !== 0) {
    if (/not (signed|logged) in|sign in|log in|agy login/i.test(raw)) {
      return {
        ...nothing,
        status: 'signed_out',
        summary: `Not signed in on ${device}.`,
        problem: `Run agy login on ${device}.`,
      };
    }
    const why = exitCode === 124 ? 'It did not answer in time.' : raw.slice(0, 300);
    return {
      ...nothing,
      status: 'unavailable',
      summary: 'Its usage is not known.',
      problem: `agy usage failed. ${why || `It ended with ${exitCode} and said nothing.`}`,
    };
  }

  // Nobody has seen its figures while signed in, so only what is clearly named counts.
  const json = safeJsonObject(raw);
  const plan = json
    ? (stringField(json.plan) ??
      stringField(json.tier) ??
      stringField(json.planName) ??
      stringField(json.subscription))
    : null;
  const quotas = json ? extractGenericQuotas(json) : [];
  const status = statusOf(quotas);
  const summary = status === 'unknown' ? 'It gave no figures that the hub knows.' : '';
  return { ...nothing, status, plan, summary, quotas };
}

function parseCodexUsage(
  probe: ParsedProbe,
): Pick<ToolUsageItem, 'status' | 'plan' | 'summary' | 'quotas' | 'activity' | 'figuresFrom'> {
  const activity: ToolUsageActivity = {
    sessionsCount: probe.codexSessions,
    recentTokens: probe.codexTokens,
    lastUsedAt: probe.codexLastAt,
  };
  const quotas: ToolUsageQuota[] = [];
  const rl = probe.codexRateLimits;
  const plan = rl ? stringField(rl.plan_type) : null;

  if (rl) {
    for (const [name, limit] of [
      ['First limit', rl.primary],
      ['Second limit', rl.secondary],
    ] as const) {
      if (!isRecord(limit) || typeof limit.used_percent !== 'number') continue;
      const { used_percent: used, window_minutes: minutes, resets_at: resetsAt } = limit;
      quotas.push({
        label: typeof minutes === 'number' ? formatWindowLabel(minutes, name) : name,
        usedPercent: clampPercent(used),
        remainingText: `${Math.max(0, Math.round(100 - used))}% left`,
        resetsAt: normalizeResetTimestamp(resetsAt),
      });
    }
  }

  return {
    status: statusOf(quotas),
    plan,
    summary: quotas.length > 0 ? '' : 'Its limits are known after its first session.',
    quotas,
    activity,
    figuresFrom: quotas.length > 0 ? (probe.codexLimitsAt ?? probe.codexLastAt) : null,
  };
}

function extractGenericQuotas(json: Record<string, unknown>): ToolUsageQuota[] {
  const quotas: ToolUsageQuota[] = [];
  const arrays = [json.quotas, json.models, json.buckets, json.limits, json.windows];
  for (const candidate of arrays) {
    if (!Array.isArray(candidate)) continue;
    for (const entry of candidate) {
      if (!isRecord(entry)) continue;
      const label =
        stringField(entry.label) ??
        stringField(entry.name) ??
        stringField(entry.model) ??
        stringField(entry.tier);
      if (!label) continue;
      const used =
        typeof entry.usedPercent === 'number'
          ? entry.usedPercent
          : typeof entry.used_percent === 'number'
            ? entry.used_percent
            : typeof entry.remainingFraction === 'number'
              ? (1 - entry.remainingFraction) * 100
              : typeof entry.remaining_percent === 'number'
                ? 100 - entry.remaining_percent
                : null;
      const resetsAt = normalizeResetTimestamp(
        entry.resetsAt ?? entry.resets_at ?? entry.resetTime,
      );
      const remainingText =
        stringField(entry.remainingText) ??
        (used !== null ? `${Math.max(0, Math.round(100 - used))}% left` : null);
      quotas.push({
        label,
        usedPercent: used !== null ? clampPercent(used) : null,
        remainingText,
        resetsAt,
      });
    }
    if (quotas.length > 0) break;
  }
  return quotas.slice(0, 8);
}

function extractClaudeStatsTokens(stats: Record<string, unknown> | null): number | null {
  if (!stats) return null;
  if (typeof stats.totalTokens === 'number') return stats.totalTokens;
  if (isRecord(stats.modelUsage)) {
    let sum = 0;
    for (const entry of Object.values(stats.modelUsage)) {
      if (!isRecord(entry)) continue;
      for (const key of ['inputTokens', 'outputTokens', 'cacheReadInputTokens']) {
        if (typeof entry[key] === 'number') sum += entry[key];
      }
    }
    return sum > 0 ? sum : null;
  }
  return null;
}

function fallbackFromSurvey(
  machine: StoredMachine,
  online: boolean | null,
  found: FoundTool,
  checkedAt: string,
): ToolUsageItem {
  const isSignedOut = found.signedIn === false;
  const summary = isSignedOut
    ? `Not signed in on ${machine.device}.`
    : 'The hub can’t ask this tool for its usage.';
  return {
    id: `${machine.id}:${found.tool}`,
    machineId: machine.id,
    device: machine.device,
    machineOnline: online,
    tool: found.tool,
    installed: found.path !== null,
    path: found.path,
    version: found.version,
    signedIn: found.signedIn,
    status: isSignedOut ? 'signed_out' : 'unknown',
    plan: null,
    summary,
    quotas: [],
    figuresFrom: null,
    activity: null,
    problem: null,
    checkedAt,
  };
}

function between(text: string, startMarker: string, endMarker: string): string {
  const start = text.indexOf(startMarker);
  if (start < 0) return '';
  const from = start + startMarker.length;
  const end = text.indexOf(endMarker, from);
  return end < 0 ? text.slice(from) : text.slice(from, end);
}

function safeJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function formatWindowLabel(minutes: number, fallback: string): string {
  if (minutes >= 10_080) return 'Weekly window';
  if (minutes >= 1_440) return `${Math.round(minutes / 1_440)}-day window`;
  if (minutes >= 60) return `${Math.round(minutes / 60)}-hour window`;
  return fallback;
}

function normalizeResetTimestamp(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value > 10_000_000_000 ? value : value * 1_000;
    return new Date(ms).toISOString();
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  return null;
}
