import type {
  RedmineActivity,
  RedmineIssueRef,
  RedmineMeta,
  RedminePlannedIssue,
  RedminePlannedPushEntry,
  RedminePullCandidate,
  RedminePullPlan,
  RedminePullResult,
  RedminePushPlan,
  RedminePushResult,
  RedmineSettings,
  RedmineTicketLink,
  RedmineTracker,
} from '@eng/contracts';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { OpenIssueTracker } from '../ports/issue-tracker';
import type { StoredRedmineLink, StoredRedmineSettings, StoredTimeEntry } from '../ports/records';
import type { OpenRedmine, RedmineClient, RedmineProblem } from '../ports/redmine';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { openJiraAccount } from './jira-account';
import {
  findCachedJiraTicket,
  isAssignedListFresh,
  rememberJiraTicket,
  rememberJiraTickets,
} from './ticket-cache';
import {
  dayWindow,
  entryDurationSeconds,
  isInWindow,
  localDateString,
  normalizeTimeZone,
} from './time-math';

export interface RedmineServices {
  openRedmine: OpenRedmine;
  openIssueTracker?: OpenIssueTracker | undefined;
  clock: Clock;
}

const jiraKeyPattern = /\b([A-Z][A-Z0-9_]{1,49}-\d{1,10})\b/i;
const directRedmineKeyPattern = /^(?:RM|REDMINE)-(\d{1,10})$/i;

/** Returns the Redmine issue ID if `ticketKey` is a direct Redmine reference like `RM-271`. */
export function parseDirectRedmineKey(ticketKey: string): number | null {
  const match = directRedmineKeyPattern.exec(ticketKey.trim());
  if (!match?.[1]) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * Exact boundary check for a Jira ticket key in a Redmine issue subject.
 * Prevents `COG-258` from matching `COG-2583`.
 */
export function matchesJiraKeyInSubject(subject: string, ticketKey: string): boolean {
  const escaped = ticketKey
    .trim()
    .toUpperCase()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?<![A-Z0-9])${escaped}(?![0-9])`, 'i');
  return pattern.test(subject);
}

/** Extracts the first Jira-style ticket key (e.g. `COG-2583`) from a Redmine subject. */
export function extractJiraKeyFromSubject(subject: string): string | null {
  const match = jiraKeyPattern.exec(subject);
  return match?.[1] ? match[1].toUpperCase() : null;
}

/**
 * Picks the strongest matching Redmine issue for a Jira ticket key:
 * 1. Must match with exact key boundaries.
 * 2. Prefers open issues over closed issues.
 * 3. Among ties, prefers the highest issue ID (most recent).
 */
export function pickBestMatchingIssue(
  issues: readonly RedmineIssueRef[],
  ticketKey: string,
): RedmineIssueRef | null {
  const matches = issues.filter((issue) => matchesJiraKeyInSubject(issue.subject, ticketKey));
  if (matches.length === 0) return null;
  matches.sort((a, b) => {
    if (a.isClosed !== b.isClosed) return a.isClosed ? 1 : -1;
    return b.id - a.id;
  });
  return matches[0] ?? null;
}

export function formatRedmineSubject(ticketKey: string, summary: string | null): string {
  const cleanKey = ticketKey.trim().toUpperCase();
  const cleanSummary = summary?.trim();
  if (!cleanSummary) return cleanKey;
  if (matchesJiraKeyInSubject(cleanSummary, cleanKey)) return cleanSummary.slice(0, 255);
  return `${cleanKey} - ${cleanSummary}`.slice(0, 255);
}

export function openRedmineAccount(
  workspace: WorkspaceContext,
  openRedmine: OpenRedmine,
  connectionId: string,
): Result<{ client: RedmineClient; address: string; label: string }> {
  const connection = workspace.connections.find(connectionId);
  if (!connection) {
    return refused('not_found', 'This connection does not exist in this workspace.');
  }
  if (connection.service !== 'redmine') {
    return refused('invalid', 'This connection is not to Redmine.');
  }
  if (!connection.address) {
    return refused('invalid', 'This Redmine connection has no site address.');
  }
  const reading = workspace.secrets.read(connectionId);
  if (!reading.ok) {
    return refused('unavailable', 'The API key can’t be read any more. Replace it in Connections.');
  }
  return done({
    client: openRedmine({ address: connection.address, token: reading.secret }),
    address: connection.address,
    label: connection.label,
  });
}

export function fromRedmine({ kind, message }: RedmineProblem) {
  if (kind === 'not_found') return refused('not_found', message);
  if (kind === 'refused') return refused('invalid', message);
  return refused('unavailable', message);
}

function linkRecordId(connectionId: string, ticketKey: string): string {
  return `${connectionId}:${ticketKey.trim().toUpperCase()}`;
}

function defaultSettings(connectionId: string): RedmineSettings {
  return {
    connectionId,
    defaultProjectId: null,
    defaultTrackerId: null,
    defaultActivityId: null,
    meetingsIssueId: null,
    meetingsActivityId: null,
    dailyTargetHours: 4,
  };
}

export function readRedmineSettings(
  workspace: WorkspaceContext,
  connectionId: string,
): RedmineSettings {
  const saved = workspace.redmineSettings.find(connectionId);
  if (!saved) return defaultSettings(connectionId);
  return {
    connectionId,
    defaultProjectId: saved.defaultProjectId,
    defaultTrackerId: saved.defaultTrackerId,
    defaultActivityId: saved.defaultActivityId,
    meetingsIssueId: saved.meetingsIssueId,
    meetingsActivityId: saved.meetingsActivityId,
    dailyTargetHours: saved.dailyTargetHours,
  };
}

export function saveRedmineSettings(
  workspace: WorkspaceContext,
  connectionId: string,
  patch: {
    defaultProjectId?: number | null | undefined;
    defaultTrackerId?: number | null | undefined;
    defaultActivityId?: number | null | undefined;
    meetingsIssueId?: number | null | undefined;
    meetingsActivityId?: number | null | undefined;
    dailyTargetHours?: number | null | undefined;
  },
): Result<RedmineSettings> {
  const connection = workspace.connections.find(connectionId);
  if (!connection) {
    return refused('not_found', 'This connection does not exist in this workspace.');
  }
  if (connection.service !== 'redmine') {
    return refused('invalid', 'This connection is not to Redmine.');
  }
  const current = readRedmineSettings(workspace, connectionId);
  const next: StoredRedmineSettings = {
    id: connectionId,
    connectionId,
    defaultProjectId:
      patch.defaultProjectId !== undefined ? patch.defaultProjectId : current.defaultProjectId,
    defaultTrackerId:
      patch.defaultTrackerId !== undefined ? patch.defaultTrackerId : current.defaultTrackerId,
    defaultActivityId:
      patch.defaultActivityId !== undefined ? patch.defaultActivityId : current.defaultActivityId,
    meetingsIssueId:
      patch.meetingsIssueId !== undefined ? patch.meetingsIssueId : current.meetingsIssueId,
    meetingsActivityId:
      patch.meetingsActivityId !== undefined
        ? patch.meetingsActivityId
        : current.meetingsActivityId,
    dailyTargetHours:
      patch.dailyTargetHours !== undefined ? patch.dailyTargetHours : current.dailyTargetHours,
  };
  workspace.atomically(() => {
    workspace.redmineSettings.save(next);
    workspace.audit.record('redmine_settings_changed', connection.label);
  });
  return done(readRedmineSettings(workspace, connectionId));
}

export async function readRedmineMeta(
  workspace: WorkspaceContext,
  services: RedmineServices,
  connectionId: string,
): Promise<Result<RedmineMeta>> {
  const opened = openRedmineAccount(workspace, services.openRedmine, connectionId);
  if (!opened.ok) return opened;
  const [projects, trackers, activities] = await Promise.all([
    opened.value.client.listProjects(),
    opened.value.client.listTrackers(),
    opened.value.client.listActivities(),
  ]);
  if (!projects.ok) return fromRedmine(projects.problem);
  if (!trackers.ok) return fromRedmine(trackers.problem);
  if (!activities.ok) return fromRedmine(activities.problem);
  return done({
    projects: projects.value,
    trackers: trackers.value,
    activities: activities.value,
    settings: readRedmineSettings(workspace, connectionId),
  });
}

export function listRedmineLinks(workspace: WorkspaceContext): RedmineTicketLink[] {
  return workspace.redmineLinks.list().map(({ ticketKey, connectionId, issue }) => ({
    ticketKey,
    connectionId,
    issue,
  }));
}

async function resolveSingleKey(
  workspace: WorkspaceContext,
  client: RedmineClient,
  clock: Clock,
  connectionId: string,
  ticketKey: string,
  refresh: boolean,
): Promise<Result<RedmineTicketLink | null>> {
  const key = ticketKey.trim().toUpperCase();
  const id = linkRecordId(connectionId, key);
  if (!refresh) {
    const cached = workspace.redmineLinks.find(id);
    if (cached) {
      return done({ ticketKey: cached.ticketKey, connectionId, issue: cached.issue });
    }
  }

  const directId = parseDirectRedmineKey(key);
  let matched: RedmineIssueRef | null = null;
  if (directId !== null) {
    const found = await client.readIssue(directId);
    if (!found.ok) {
      if (found.problem.kind === 'not_found') return done(null);
      return fromRedmine(found.problem);
    }
    matched = found.value;
  } else {
    const search = await client.findIssuesBySubject(key);
    if (!search.ok) return fromRedmine(search.problem);
    matched = pickBestMatchingIssue(search.value, key);
  }

  if (!matched) {
    if (refresh) workspace.redmineLinks.remove(id);
    return done(null);
  }

  const record: StoredRedmineLink = {
    id,
    connectionId,
    ticketKey: key,
    issue: matched,
    linkedAt: clock.now().toISOString(),
  };
  workspace.redmineLinks.save(record);
  return done({ ticketKey: key, connectionId, issue: matched });
}

async function mapConcurrent<Item, Output>(
  items: readonly Item[],
  limit: number,
  worker: (item: Item) => Promise<Output>,
): Promise<Output[]> {
  if (items.length === 0) return [];
  const results = new Array<Output>(items.length);
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      const item = items[current];
      if (item !== undefined) {
        results[current] = await worker(item);
      }
    }
  });
  await Promise.all(runners);
  return results;
}

export async function resolveRedmineLinks(
  workspace: WorkspaceContext,
  services: RedmineServices,
  connectionId: string,
  ticketKeys: readonly string[],
  refresh = false,
): Promise<Result<{ links: RedmineTicketLink[]; unmatched: string[] }>> {
  const opened = openRedmineAccount(workspace, services.openRedmine, connectionId);
  if (!opened.ok) return opened;

  const uniqueKeys = [...new Set(ticketKeys.map((k) => k.trim().toUpperCase()))];
  const resolvedList = await mapConcurrent(uniqueKeys, 6, async (key) => ({
    key,
    resolved: await resolveSingleKey(
      workspace,
      opened.value.client,
      services.clock,
      connectionId,
      key,
      refresh,
    ),
  }));

  const links: RedmineTicketLink[] = [];
  const unmatched: string[] = [];
  for (const { key, resolved } of resolvedList) {
    if (!resolved.ok) return resolved;
    if (resolved.value) links.push(resolved.value);
    else unmatched.push(key);
  }

  return done({ links, unmatched });
}

export async function createRedmineIssueForTicket(
  workspace: WorkspaceContext,
  services: RedmineServices,
  connectionId: string,
  input: {
    ticketKey: string;
    subject: string;
    projectId: number;
    trackerId?: number | undefined;
    description?: string | undefined;
    assignToMe?: boolean | undefined;
  },
): Promise<Result<RedmineTicketLink>> {
  const opened = openRedmineAccount(workspace, services.openRedmine, connectionId);
  if (!opened.ok) return opened;

  const key = input.ticketKey.trim().toUpperCase();
  // Always check Redmine first to avoid creating a duplicate issue.
  const existing = await resolveSingleKey(
    workspace,
    opened.value.client,
    services.clock,
    connectionId,
    key,
    true,
  );
  if (!existing.ok) return existing;
  if (existing.value) {
    return refused('conflict', `${key} already exists in Redmine as #${existing.value.issue.id}.`);
  }

  let assignedToId: number | undefined;
  if (input.assignToMe !== false) {
    const me = await opened.value.client.whoAmI();
    if (me.ok) assignedToId = me.value.id;
  }

  const created = await opened.value.client.createIssue({
    projectId: input.projectId,
    subject: input.subject.trim(),
    trackerId: input.trackerId,
    description: input.description,
    assignedToId,
  });
  if (!created.ok) return fromRedmine(created.problem);

  const record: StoredRedmineLink = {
    id: linkRecordId(connectionId, key),
    connectionId,
    ticketKey: key,
    issue: created.value,
    linkedAt: services.clock.now().toISOString(),
  };
  workspace.atomically(() => {
    workspace.redmineLinks.save(record);
    workspace.audit.record(
      'redmine_issue_created',
      `#${created.value.id} ${created.value.subject}`,
    );
  });
  return done({ ticketKey: key, connectionId, issue: created.value });
}

function secondsToRedmineHours(seconds: number): number {
  return Math.max(0.01, Math.round((seconds / 3600) * 100) / 100);
}

function pickDefaultActivityId(
  activities: readonly RedmineActivity[],
  settings: RedmineSettings,
  isMeeting: boolean,
): number | null {
  if (isMeeting) {
    if (settings.meetingsActivityId) return settings.meetingsActivityId;
    const meeting = activities.find((a) => /meeting/i.test(a.name));
    if (meeting) return meeting.id;
  }
  if (settings.defaultActivityId) return settings.defaultActivityId;
  const dev = activities.find((a) => /dev/i.test(a.name));
  if (dev) return dev.id;
  const flagged = activities.find((a) => a.isDefault);
  return flagged?.id ?? activities[0]?.id ?? null;
}

function pickDefaultTrackerId(
  trackers: readonly RedmineTracker[],
  settings: RedmineSettings,
  issueType: string | null,
): number | null {
  if (issueType && /bug/i.test(issueType)) {
    const bug = trackers.find((t) => /bug/i.test(t.name));
    if (bug) return bug.id;
  }
  if (settings.defaultTrackerId) return settings.defaultTrackerId;
  const feature = trackers.find((t) => /feature/i.test(t.name));
  return feature?.id ?? trackers[0]?.id ?? null;
}

function spentDayOf(entry: StoredTimeEntry, timeZone: string): string {
  if (entry.day !== undefined) return entry.day;
  return localDateString(new Date(entry.startedAt), timeZone);
}

export async function planRedminePush(
  workspace: WorkspaceContext,
  services: RedmineServices,
  connectionId: string,
  input:
    | { scope: 'day'; date: string; tz?: string | undefined }
    | { scope: 'all'; tz?: string | undefined },
): Promise<Result<RedminePushPlan>> {
  const opened = openRedmineAccount(workspace, services.openRedmine, connectionId);
  if (!opened.ok) return opened;

  const timeZone = normalizeTimeZone(input.tz);
  const nowMs = services.clock.now().getTime();
  const allStored = workspace.timeEntries.list();

  const unsynced = allStored.filter((entry) => {
    if (entry.redmine) return false;
    if (entry.day === undefined && entry.endedAt === null) return false;
    if (input.scope === 'day') {
      const window = dayWindow(input.date, timeZone);
      return isInWindow(entry, window, nowMs);
    }
    return true;
  });

  if (unsynced.length === 0) {
    const metaRes = await readRedmineMeta(workspace, services, connectionId);
    if (!metaRes.ok) return metaRes;
    return done({
      connectionId,
      connectionLabel: opened.value.label,
      issuesToCreate: [],
      entriesToPush: [],
      unpulledRemoteCount: 0,
      unpulledRemoteDates: [],
      meta: metaRes.value,
    });
  }

  // Run Redmine metadata, link resolution (reusing existing cached links, live-checking only unlinked
  // keys in parallel), and existing time-entry check concurrently.
  const distinctKeys = [...new Set(unsynced.map((e) => e.ticketKey.trim().toUpperCase()))];
  const dates = unsynced.map((e) => spentDayOf(e, timeZone)).sort();
  const fromDate = dates[0];
  const toDate = dates.at(-1);

  const [metaRes, resolved, existingEntriesRes] = await Promise.all([
    readRedmineMeta(workspace, services, connectionId),
    resolveRedmineLinks(workspace, services, connectionId, distinctKeys, false),
    opened.value.client.listMyTimeEntries({ from: fromDate, to: toDate }),
  ]);
  if (!metaRes.ok) return metaRes;
  if (!resolved.ok) return resolved;
  const meta = metaRes.value;

  const linkByKey = new Map(resolved.value.links.map((link) => [link.ticketKey, link]));

  // Detect unpulled remote entries and warn about already-logged time.
  const knownRedmineEntryIds = new Set<number>();
  for (const entry of allStored) {
    if (entry.redmine?.connectionId === connectionId) {
      knownRedmineEntryIds.add(entry.redmine.timeEntryId);
    }
  }

  const existingHoursMap = new Map<string, number>();
  const unpulledDates = new Set<string>();
  let unpulledRemoteCount = 0;
  if (existingEntriesRes.ok) {
    for (const te of existingEntriesRes.value) {
      if (!knownRedmineEntryIds.has(te.id)) {
        unpulledRemoteCount += 1;
        unpulledDates.add(te.spentOn);
      }
      if (te.issueId !== null) {
        const k = `${te.issueId}:${te.spentOn}`;
        existingHoursMap.set(k, (existingHoursMap.get(k) ?? 0) + te.hours);
      }
    }
  }

  const defaultProjectId = meta.settings.defaultProjectId ?? meta.projects[0]?.id ?? null;
  const jiraConnections = workspace.connections.list().filter((c) => c.service === 'jira');
  const unmatchedKeys = resolved.value.unmatched.filter(
    (key) => parseDirectRedmineKey(key) === null,
  );

  // Reuse synced/cached Jira tickets first; only query Jira for keys we don't have yet.
  const preferredConnFor = (key: string): string | undefined => {
    const sample = unsynced.find((e) => e.ticketKey.trim().toUpperCase() === key);
    return sample?.site?.connectionId ?? jiraConnections[0]?.id;
  };

  if (services.openIssueTracker && jiraConnections.length > 0 && unmatchedKeys.length > 0) {
    const openTracker = services.openIssueTracker;
    const missingAfterCache = unmatchedKeys.filter(
      (key) => !findCachedJiraTicket(workspace, key, preferredConnFor(key)),
    );

    if (missingAfterCache.length > 0) {
      // One batch listAssigned() call per stale Jira connection warms the shared cache for all open/sprint tickets.
      const connectionsToRefresh = [
        ...new Set(
          missingAfterCache
            .map((key) => preferredConnFor(key))
            .filter(
              (id): id is string => id !== undefined && !isAssignedListFresh(workspace, id, nowMs),
            ),
        ),
      ];
      await Promise.all(
        connectionsToRefresh.map(async (connId) => {
          const openedJira = openJiraAccount(workspace, openTracker, connId);
          if (!openedJira.ok) return;
          const listed = await openedJira.value.tracker.listAssigned();
          if (listed.ok) {
            rememberJiraTickets(workspace, connId, listed.value.tickets, {
              fromAssignedList: true,
              nowMs,
            });
          }
        }),
      );

      // Only fetch individual tickets (in parallel) that were not in the assigned list (e.g. older closed tickets).
      const stillMissing = missingAfterCache.filter(
        (key) => !findCachedJiraTicket(workspace, key, preferredConnFor(key)),
      );
      await mapConcurrent(stillMissing, 6, async (key) => {
        const connId = preferredConnFor(key);
        if (!connId) return;
        const openedJira = openJiraAccount(workspace, openTracker, connId);
        if (!openedJira.ok) return;
        const jiraTicket = await openedJira.value.tracker.readTicket(key);
        if (jiraTicket.ok) {
          rememberJiraTicket(workspace, connId, jiraTicket.value);
        }
      });
    }
  }

  const issuesToCreate: RedminePlannedIssue[] = unmatchedKeys.map((key) => {
    const sample = unsynced.find((e) => e.ticketKey.trim().toUpperCase() === key);
    const cached = findCachedJiraTicket(workspace, key, preferredConnFor(key));
    const summary = cached?.summary ?? sample?.ticketSummary ?? null;
    const issueType = cached?.issueType ?? null;
    return {
      ticketKey: key,
      subject: formatRedmineSubject(key, summary),
      projectId: defaultProjectId,
      trackerId: pickDefaultTrackerId(meta.trackers, meta.settings, issueType),
      issueType,
    };
  });

  const entriesToPush: RedminePlannedPushEntry[] = unsynced.map((entry) => {
    const key = entry.ticketKey.trim().toUpperCase();
    const link = linkByKey.get(key);
    const cached = findCachedJiraTicket(workspace, key, entry.site?.connectionId);
    const spentOn = spentDayOf(entry, timeZone);
    const seconds = entryDurationSeconds(entry, nowMs);
    const hours = secondsToRedmineHours(seconds);
    const isMeeting =
      (meta.settings.meetingsIssueId !== null &&
        link?.issue.id === meta.settings.meetingsIssueId) ||
      /\bmeetings?\b/i.test(link?.issue.subject ?? entry.ticketSummary ?? '');
    const existingHours = link ? (existingHoursMap.get(`${link.issue.id}:${spentOn}`) ?? 0) : 0;

    return {
      entryId: entry.id,
      ticketKey: key,
      ticketSummary: entry.ticketSummary ?? cached?.summary ?? null,
      spentOn,
      seconds,
      hours,
      comment: entry.comment,
      redmineIssueId: link?.issue.id ?? null,
      redmineIssueUrl: link?.issue.url ?? null,
      redmineIssueSubject: link?.issue.subject ?? null,
      activityId: pickDefaultActivityId(meta.activities, meta.settings, isMeeting),
      existingRedmineHoursOnDay: Math.round(existingHours * 100) / 100,
    };
  });

  // Sort oldest day first, matching Redmine logging convention.
  entriesToPush.sort((a, b) => a.spentOn.localeCompare(b.spentOn));

  return done({
    connectionId,
    connectionLabel: opened.value.label,
    issuesToCreate,
    entriesToPush,
    unpulledRemoteCount,
    unpulledRemoteDates: [...unpulledDates].sort(),
    meta,
  });
}

export async function executeRedminePush(
  workspace: WorkspaceContext,
  services: RedmineServices,
  connectionId: string,
  input: {
    issuesToCreate: readonly {
      ticketKey: string;
      subject: string;
      projectId: number;
      trackerId?: number | undefined;
      assignToMe?: boolean | undefined;
    }[];
    entriesToPush: readonly {
      entryId: string;
      spentOn: string;
      hours: number;
      activityId: number;
      comment?: string | undefined;
    }[];
  },
): Promise<Result<RedminePushResult>> {
  const opened = openRedmineAccount(workspace, services.openRedmine, connectionId);
  if (!opened.ok) return opened;

  // Enforce pull-before-push when Redmine has entries in the target date range that are not synced yet.
  if (input.entriesToPush.length > 0) {
    const pushDates = input.entriesToPush.map((e) => e.spentOn).sort();
    const remoteCheck = await opened.value.client.listMyTimeEntries({
      from: pushDates[0],
      to: pushDates.at(-1),
    });
    if (!remoteCheck.ok) return fromRedmine(remoteCheck.problem);
    const knownIds = new Set<number>();
    for (const entry of workspace.timeEntries.list()) {
      if (entry.redmine?.connectionId === connectionId) {
        knownIds.add(entry.redmine.timeEntryId);
      }
    }
    const unpulled = remoteCheck.value.filter((te) => !knownIds.has(te.id));
    if (unpulled.length > 0) {
      return refused(
        'conflict',
        `Redmine has ${unpulled.length} unsynced ${unpulled.length === 1 ? 'entry' : 'entries'} in this date range. Pull from Redmine first before pushing.`,
      );
    }
  }

  const createdIssues: RedmineTicketLink[] = [];
  const pushedEntryIds: string[] = [];
  const skippedEntryIds: string[] = [];
  const failed: RedminePushResult['failed'] = [];

  // 1. Create approved issues first (re-checking Redmine to prevent duplicates).
  for (const issueInput of input.issuesToCreate) {
    const key = issueInput.ticketKey.trim().toUpperCase();
    const existing = await resolveSingleKey(
      workspace,
      opened.value.client,
      services.clock,
      connectionId,
      key,
      true,
    );
    if (!existing.ok) {
      failed.push({ kind: 'issue', id: key, message: existing.problem.message });
      continue;
    }
    if (existing.value) {
      // Already exists in Redmine; link cached, no duplicate created.
      continue;
    }
    const created = await createRedmineIssueForTicket(
      workspace,
      services,
      connectionId,
      issueInput,
    );
    if (!created.ok) {
      failed.push({ kind: 'issue', id: key, message: created.problem.message });
      continue;
    }
    createdIssues.push(created.value);
  }

  // 2. Push approved time entries one by one, marking each synced immediately.
  for (const item of input.entriesToPush) {
    const stored = workspace.timeEntries.find(item.entryId);
    if (!stored) {
      skippedEntryIds.push(item.entryId);
      continue;
    }
    if (stored.redmine) {
      // Already synced — never duplicate!
      skippedEntryIds.push(item.entryId);
      continue;
    }
    if (stored.day === undefined && stored.endedAt === null) {
      failed.push({
        kind: 'entry',
        id: item.entryId,
        message: 'Stop the running timer before pushing this entry.',
      });
      continue;
    }

    const key = stored.ticketKey.trim().toUpperCase();
    const link = workspace.redmineLinks.find(linkRecordId(connectionId, key));
    if (!link) {
      failed.push({
        kind: 'entry',
        id: item.entryId,
        message: `No Redmine issue found for ${key}. Create it first.`,
      });
      continue;
    }

    const pushed = await opened.value.client.createTimeEntry({
      issueId: link.issue.id,
      spentOn: item.spentOn,
      hours: item.hours,
      activityId: item.activityId,
      comments: item.comment?.trim() ?? stored.comment,
    });
    if (!pushed.ok) {
      failed.push({ kind: 'entry', id: item.entryId, message: pushed.problem.message });
      continue;
    }

    const syncedAt = services.clock.now().toISOString();
    const updated: StoredTimeEntry = {
      ...stored,
      comment: item.comment?.trim() ?? stored.comment,
      redmine: {
        connectionId,
        issueId: link.issue.id,
        issueUrl: link.issue.url,
        timeEntryId: pushed.value.id,
        syncedAt,
      },
    };
    workspace.timeEntries.save(updated);
    pushedEntryIds.push(item.entryId);
  }

  if (pushedEntryIds.length > 0) {
    workspace.audit.record(
      'redmine_time_pushed',
      `Pushed ${pushedEntryIds.length} ${pushedEntryIds.length === 1 ? 'entry' : 'entries'} to ${opened.value.label}`,
    );
  }

  return done({ createdIssues, pushedEntryIds, skippedEntryIds, failed });
}

export async function planRedminePull(
  workspace: WorkspaceContext,
  services: RedmineServices,
  connectionId: string,
  input:
    | { scope: 'day'; date: string; tz?: string | undefined }
    | { scope: 'all'; from?: string | undefined; to?: string | undefined; tz?: string | undefined },
): Promise<Result<RedminePullPlan>> {
  const opened = openRedmineAccount(workspace, services.openRedmine, connectionId);
  if (!opened.ok) return opened;

  const timeZone = normalizeTimeZone(input.tz);
  const nowMs = services.clock.now().getTime();
  const query =
    input.scope === 'day'
      ? { from: input.date, to: input.date }
      : { from: input.from, to: input.to };

  const remoteRes = await opened.value.client.listMyTimeEntries(query);
  if (!remoteRes.ok) return fromRedmine(remoteRes.problem);

  const allLocal = workspace.timeEntries.list();
  const knownRedmineEntryIds = new Set<number>();
  const localUnsynced: Array<{
    entry: StoredTimeEntry;
    day: string;
    seconds: number;
    key: string;
    directIssueId: number | null;
    comment: string;
  }> = [];

  for (const entry of allLocal) {
    if (entry.redmine?.connectionId === connectionId) {
      knownRedmineEntryIds.add(entry.redmine.timeEntryId);
    } else if (!entry.redmine && (entry.day !== undefined || entry.endedAt !== null)) {
      const key = entry.ticketKey.trim().toUpperCase();
      localUnsynced.push({
        entry,
        day: spentDayOf(entry, timeZone),
        seconds: entryDurationSeconds(entry, nowMs),
        key,
        directIssueId: parseDirectRedmineKey(key),
        comment: entry.comment.trim().toLowerCase(),
      });
    }
  }

  let alreadySyncedCount = 0;
  const unseen = remoteRes.value.filter((te) => {
    if (knownRedmineEntryIds.has(te.id)) {
      alreadySyncedCount += 1;
      return false;
    }
    return true;
  });

  // Resolve issue details for unique issue IDs (using cache first where available).
  const cachedByIssueId = new Map<number, RedmineIssueRef>();
  for (const link of workspace.redmineLinks.list()) {
    if (link.connectionId === connectionId) {
      cachedByIssueId.set(link.issue.id, link.issue);
    }
  }

  const uniqueIssueIds = [...new Set(unseen.flatMap((te) => (te.issueId ? [te.issueId] : [])))];
  for (const issueId of uniqueIssueIds) {
    if (cachedByIssueId.has(issueId)) continue;
    const read = await opened.value.client.readIssue(issueId);
    if (read.ok) {
      cachedByIssueId.set(issueId, read.value);
      const extracted = extractJiraKeyFromSubject(read.value.subject);
      if (extracted) {
        workspace.redmineLinks.save({
          id: linkRecordId(connectionId, extracted),
          connectionId,
          ticketKey: extracted,
          issue: read.value,
          linkedAt: services.clock.now().toISOString(),
        });
      }
    }
  }

  const claimedLocalIds = new Set<string>();
  const entriesToImport: RedminePullCandidate[] = [];
  for (const te of unseen) {
    if (te.issueId === null) continue;
    const issue = cachedByIssueId.get(te.issueId) ?? null;
    const jiraKey = issue ? extractJiraKeyFromSubject(issue.subject) : null;
    const ticketKey = jiraKey ?? `RM-${te.issueId}`;
    const seconds = Math.max(60, Math.round(te.hours * 3600));
    const remoteComment = te.comments.trim().toLowerCase();

    // Find a matching local unsynced entry on the same day + same ticket/issue so pull overrides it in place.
    const sameTicketAndDay = localUnsynced.filter(
      (local) =>
        !claimedLocalIds.has(local.entry.id) &&
        local.day === te.spentOn &&
        (local.key === ticketKey ||
          (local.directIssueId !== null && local.directIssueId === te.issueId)),
    );
    const matchedLocal =
      sameTicketAndDay.find(
        (l) => Math.abs(l.seconds - seconds) <= 60 && l.comment === remoteComment,
      ) ??
      sameTicketAndDay.find((l) => Math.abs(l.seconds - seconds) <= 60) ??
      sameTicketAndDay.find((l) => remoteComment.length > 0 && l.comment === remoteComment) ??
      sameTicketAndDay[0] ??
      null;

    if (matchedLocal) {
      claimedLocalIds.add(matchedLocal.entry.id);
    }

    entriesToImport.push({
      redmineTimeEntryId: te.id,
      issueId: te.issueId,
      issueSubject: issue?.subject ?? null,
      issueUrl: issue?.url ?? `${opened.value.address}/issues/${te.issueId}`,
      projectName: te.projectName,
      ticketKey,
      ticketSummary: issue?.subject ?? null,
      spentOn: te.spentOn,
      hours: te.hours,
      seconds,
      activityName: te.activityName,
      comments: te.comments,
      matchedLocalEntryId: matchedLocal?.entry.id ?? null,
    });
  }

  entriesToImport.sort((a, b) => b.spentOn.localeCompare(a.spentOn));

  const untouchedLocal = localUnsynced.filter((local) => {
    if (claimedLocalIds.has(local.entry.id)) return false;
    if (input.scope === 'day') return local.day === input.date;
    return true;
  });
  const untouchedLocalSeconds = untouchedLocal.reduce((sum, l) => sum + l.seconds, 0);

  return done({
    connectionId,
    connectionLabel: opened.value.label,
    entriesToImport,
    alreadySyncedCount,
    untouchedLocalCount: untouchedLocal.length,
    untouchedLocalSeconds,
  });
}

export function executeRedminePull(
  workspace: WorkspaceContext,
  clock: Clock,
  connectionId: string,
  entries: readonly {
    redmineTimeEntryId: number;
    issueId: number;
    issueUrl: string;
    ticketKey: string;
    ticketSummary?: string | null | undefined;
    spentOn: string;
    seconds: number;
    comments?: string | undefined;
    matchedLocalEntryId?: string | null | undefined;
  }[],
): Result<RedminePullResult> {
  const connection = workspace.connections.find(connectionId);
  if (connection?.service !== 'redmine') {
    return refused('not_found', 'This Redmine connection does not exist in this workspace.');
  }

  const knownIds = new Set<number>();
  for (const entry of workspace.timeEntries.list()) {
    if (entry.redmine?.connectionId === connectionId) {
      knownIds.add(entry.redmine.timeEntryId);
    }
  }

  let importedCount = 0;
  let linkedCount = 0;
  let skippedCount = 0;
  const syncedAt = clock.now().toISOString();

  workspace.atomically(() => {
    for (const item of entries) {
      if (knownIds.has(item.redmineTimeEntryId)) {
        skippedCount += 1;
        continue;
      }
      knownIds.add(item.redmineTimeEntryId);

      const redmineMeta = {
        connectionId,
        issueId: item.issueId,
        issueUrl: item.issueUrl,
        timeEntryId: item.redmineTimeEntryId,
        syncedAt,
      };

      const existingLocal = item.matchedLocalEntryId
        ? workspace.timeEntries.find(item.matchedLocalEntryId)
        : undefined;

      if (existingLocal && !existingLocal.redmine) {
        // Override matching local unsynced entry in place so no duplicate is created.
        const overridden: StoredTimeEntry = {
          id: existingLocal.id,
          ticketKey: item.ticketKey.trim().toUpperCase(),
          ticketSummary: item.ticketSummary?.trim() || existingLocal.ticketSummary,
          comment: item.comments?.trim() ?? existingLocal.comment,
          site: existingLocal.site,
          day: item.spentOn,
          seconds: item.seconds,
          redmine: redmineMeta,
        };
        workspace.timeEntries.save(overridden);
        linkedCount += 1;
      } else {
        const stored: StoredTimeEntry = {
          id: newId(),
          ticketKey: item.ticketKey.trim().toUpperCase(),
          ticketSummary: item.ticketSummary?.trim() || null,
          comment: item.comments?.trim() ?? '',
          site: null,
          day: item.spentOn,
          seconds: item.seconds,
          redmine: redmineMeta,
        };
        workspace.timeEntries.save(stored);
        importedCount += 1;
      }
    }
    const total = importedCount + linkedCount;
    if (total > 0) {
      workspace.audit.record(
        'redmine_time_pulled',
        `Synced ${total} ${total === 1 ? 'entry' : 'entries'} from ${connection.label} (${importedCount} imported, ${linkedCount} linked)`,
      );
    }
  });

  return done({ importedCount, linkedCount, skippedCount });
}
