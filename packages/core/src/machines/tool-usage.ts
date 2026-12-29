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
  services: Pick<ToolUsageServices, 'isOnline'>,
): ToolUsageResponse {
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
        items.push({
          ...cached,
          device: machine.device,
          machineOnline: online,
        });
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
    items.push({ ...cached, device: machine.device, machineOnline: services.isOnline(machine) });
  }

  let lastRefreshedAt: string | null = null;
  for (const item of items) {
    if (!lastRefreshedAt || item.checkedAt > lastRefreshedAt) {
      lastRefreshedAt = item.checkedAt;
    }
  }

  return { refreshMinutes, lastRefreshedAt, items };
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

      workspace.machines.save({
        ...machine,
        tools: { at: nowIso, found: foundResult.value },
      });

      const probeResult = await services.reviewTools.probeUsage?.(machine, { claudeFolder });
      const probeText = probeResult?.ok ? probeResult.value : '';
      const parsedProbe = parseProbeSections(probeText);

      workspace.atomically(() => {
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

export async function refreshDueToolUsage(
  workspace: WorkspaceContext,
  services: ToolUsageServices,
): Promise<void> {
  const refreshMinutes = readRefreshMinutes(workspace);
  if (refreshMinutes === 0) return;
  const current = readToolUsage(workspace, services);
  if (current.lastRefreshedAt) {
    const ageMs = services.clock.now().getTime() - Date.parse(current.lastRefreshedAt);
    if (ageMs < refreshMinutes * 60_000) return;
  }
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
  const codexLastAt = /LAST_AT:(\S+)/.exec(codexBlock)?.[1] ?? null;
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
    return {
      ...base,
      ...parsedAgy,
      problem: parsedAgy.problem ?? found.problem,
    };
  }

  if (found.tool === 'codex') {
    const parsedCodex = parseCodexUsage(probe);
    return {
      ...base,
      ...parsedCodex,
      problem: found.problem,
    };
  }

  if (found.tool === 'claude') {
    const activity: ToolUsageActivity = {
      sessionsCount: probe.claudeSessions,
      recentTokens: probe.claudeRecentTokens,
      lastUsedAt: probe.claudeLastAt,
    };
    const summary =
      probe.claudeSessions > 0
        ? `${probe.claudeSessions} local session${probe.claudeSessions === 1 ? '' : 's'} recorded${probe.claudeRecentTokens ? ` · ${formatCompactNumber(probe.claudeRecentTokens)} tokens cached` : ''}`
        : 'Signed in and ready. Live plan % is shown via /usage inside an active Claude session.';
    return {
      ...base,
      status: 'ok',
      plan: null,
      summary,
      quotas: [],
      activity,
      problem: found.problem,
    };
  }

  return fallbackFromSurvey(machine, online, found, checkedAt);
}

function parseAgyUsage(
  raw: string,
  exitCode: number | null,
  device: string,
): Pick<ToolUsageItem, 'status' | 'plan' | 'summary' | 'quotas' | 'activity' | 'problem'> {
  if (!raw && exitCode === null) {
    return {
      status: 'ok',
      plan: null,
      summary: 'Installed and ready.',
      quotas: [],
      activity: null,
      problem: null,
    };
  }

  if (exitCode !== null && exitCode !== 0) {
    const isSignedOut = /not signed in|login/i.test(raw);
    return {
      status: isSignedOut ? 'signed_out' : 'unavailable',
      plan: null,
      summary: isSignedOut ? `Sign-in required on ${device}.` : 'Could not read Antigravity quota.',
      quotas: [],
      activity: null,
      problem: raw.slice(0, 300) || `agy usage exited with ${exitCode}.`,
    };
  }

  const json = safeJsonObject(raw);
  if (json) {
    const plan =
      stringField(json.plan) ??
      stringField(json.tier) ??
      stringField(json.planName) ??
      stringField(json.subscription) ??
      null;
    const quotas = extractGenericQuotas(json);
    const highestUsed = quotas.reduce((max, q) => Math.max(max, q.usedPercent ?? 0), 0);
    const status: ToolUsageStatus =
      highestUsed >= 100 ? 'limit_reached' : highestUsed >= 85 ? 'warning' : 'ok';
    const summary =
      quotas.length > 0
        ? `${quotas.length} quota bucket${quotas.length === 1 ? '' : 's'} reported${plan ? ` (${plan})` : ''}.`
        : plan
          ? `Signed in (${plan}).`
          : 'Signed in and quota active.';
    return { status, plan, summary, quotas, activity: null, problem: null };
  }

  const cleanLine = raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' · ');
  return {
    status: 'ok',
    plan: null,
    summary: cleanLine.slice(0, 220) || 'Signed in and ready.',
    quotas: [],
    activity: null,
    problem: null,
  };
}

function parseCodexUsage(
  probe: ParsedProbe,
): Pick<ToolUsageItem, 'status' | 'plan' | 'summary' | 'quotas' | 'activity'> {
  const activity: ToolUsageActivity = {
    sessionsCount: probe.codexSessions,
    recentTokens: probe.codexTokens,
    lastUsedAt: probe.codexLastAt,
  };
  const quotas: ToolUsageQuota[] = [];
  const rl = probe.codexRateLimits;
  const plan = rl ? stringField(rl.plan_type) : null;

  if (rl) {
    const primary = isRecord(rl.primary) ? rl.primary : null;
    const secondary = isRecord(rl.secondary) ? rl.secondary : null;
    if (primary && typeof primary.used_percent === 'number') {
      const mins = typeof primary.window_minutes === 'number' ? primary.window_minutes : 300;
      quotas.push({
        label: formatWindowLabel(mins, '5-hour window'),
        usedPercent: clampPercent(primary.used_percent),
        remainingText: `${Math.max(0, Math.round(100 - primary.used_percent))}% left`,
        resetsAt: normalizeResetTimestamp(primary.resets_at),
      });
    }
    if (secondary && typeof secondary.used_percent === 'number') {
      const mins = typeof secondary.window_minutes === 'number' ? secondary.window_minutes : 10_080;
      quotas.push({
        label: formatWindowLabel(mins, 'Weekly window'),
        usedPercent: clampPercent(secondary.used_percent),
        remainingText: `${Math.max(0, Math.round(100 - secondary.used_percent))}% left`,
        resetsAt: normalizeResetTimestamp(secondary.resets_at),
      });
    }
  }

  const highest = quotas.reduce((max, q) => Math.max(max, q.usedPercent ?? 0), 0);
  const status: ToolUsageStatus =
    highest >= 100 ? 'limit_reached' : highest >= 85 ? 'warning' : 'ok';
  const summary =
    quotas.length > 0
      ? quotas.map((q) => `${q.label}: ${Math.round(q.usedPercent ?? 0)}% used`).join(' · ')
      : probe.codexSessions > 0
        ? `${probe.codexSessions} local session${probe.codexSessions === 1 ? '' : 's'} recorded.`
        : 'Signed in and ready. Usage window appears after your first Codex turn.';

  return { status, plan, summary, quotas, activity };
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
  const status: ToolUsageStatus =
    found.signedIn === false ? 'signed_out' : found.path ? 'ok' : 'unavailable';
  const summary =
    found.signedIn === false
      ? `Not signed in on ${machine.device}.`
      : found.signedIn === true
        ? `Signed in${found.version ? ` · v${found.version}` : ''}`
        : `Installed${found.version ? ` · v${found.version}` : ''}`;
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
    status,
    plan: null,
    summary,
    quotas: [],
    activity: null,
    problem: found.problem,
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

function formatCompactNumber(num: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(num);
}
