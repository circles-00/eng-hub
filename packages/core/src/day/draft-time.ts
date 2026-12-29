import type { AgentTool, DraftTimeResponse, DraftTimeRow } from '@eng/contracts';
import { machineProblemText } from '../machines/problems';
import type { Clock } from '../ports/clock';
import type { OpenIssueTracker, TrackerListedTicket } from '../ports/issue-tracker';
import type { Machines } from '../ports/machines';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { openJiraAccount } from './jira-account';
import { extractJiraKeyFromSubject, readRedmineSettings } from './redmine';
import { rememberJiraTickets } from './ticket-cache';
import {
  addCalendarDays,
  dayWindow,
  entryDurationSeconds,
  isInWindow,
  localDateString,
  normalizeTimeZone,
} from './time-math';

const quarterHour = 900;
const maxDraftDays = 31;

export interface DraftTimeServices {
  clock: Clock;
  openIssueTracker?: OpenIssueTracker | undefined;
  machines?: Machines | undefined;
}

type WorkKind = 'dev' | 'review_fix' | 'bug_fix' | 'merge_only' | 'in_progress';

interface TicketEvidence {
  ticketKey: string;
  ticketSummary: string | null;
  connectionId: string | null;
  issueType: string | null;
  reasons: string[];
  commitCount: number;
  devCommitCount: number;
  mergeCommitCount: number;
  reviewFixCommitCount: number;
  firstCommitMs: number | null;
  lastCommitMs: number | null;
  hasAgent: boolean;
  hasPrUpdate: boolean;
  isInProgress: boolean;
}

interface ParsedCommit {
  timestampMs: number;
  day: string;
  localTime: string;
  subject: string;
  ticketKey: string;
  isMerge: boolean;
  isReviewFix: boolean;
  isBugFix: boolean;
  filesChanged: number;
  linesChanged: number;
}

function formatEuropeanDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

function localTimeString(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  }).format(date);
}

function roundTo15Min(seconds: number, minSeconds = quarterHour): number {
  const rounded = Math.round(seconds / quarterHour) * quarterHour;
  return Math.max(minSeconds, rounded);
}

function listDaysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  let cursor = from;
  while (cursor <= to && days.length < maxDraftDays) {
    days.push(cursor);
    cursor = addCalendarDays(cursor, 1);
  }
  return days;
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/**
 * Reads the user's own git commits across workspace project checkouts on connected machines.
 * Best-effort and strictly read-only: offline machines or missing folders are skipped quietly.
 */
async function collectGitCommits(
  workspace: WorkspaceContext,
  machines: Machines | undefined,
  from: string,
  to: string,
  timeZone: string,
): Promise<{ commits: ParsedCommit[]; reposChecked: number }> {
  if (!machines) return { commits: [], reposChecked: 0 };

  const storedMachines = new Map(workspace.machines.list().map((m) => [m.id, m]));
  const seenCheckouts = new Set<string>();
  const commits: ParsedCommit[] = [];
  let reposChecked = 0;

  const sinceArg = `--since=${from} 00:00:00`;
  const untilArg = `--until=${addCalendarDays(to, 1)} 00:00:00`;

  for (const project of workspace.projects.list()) {
    for (const [machineId, folder] of Object.entries(project.checkouts)) {
      if (!folder) continue;
      const key = `${machineId}:${folder}`;
      if (seenCheckouts.has(key)) continue;
      seenCheckouts.add(key);

      const machine = storedMachines.get(machineId);
      if (!machine) continue;
      const access = { id: machine.id, device: machine.device, login: machine.login };

      // Identify the repo's configured git user so we only inspect the user's own commits.
      const emailRes = await machines.executor.run(access, {
        program: 'git',
        args: ['config', 'user.email'],
        folder,
      });
      const userEmail =
        emailRes.ok && emailRes.value.exitCode === 0
          ? decodeUtf8(emailRes.value.output).trim().toLowerCase()
          : '';
      const nameRes = await machines.executor.run(access, {
        program: 'git',
        args: ['config', 'user.name'],
        folder,
      });
      const userName =
        nameRes.ok && nameRes.value.exitCode === 0
          ? decodeUtf8(nameRes.value.output).trim().toLowerCase()
          : '';

      const logArgs = [
        'log',
        '--all',
        '--source',
        '--shortstat',
        sinceArg,
        untilArg,
        '--format=COMMIT%x1f%aI%x1f%S%x1f%D%x1f%s',
      ];
      if (userEmail) logArgs.push(`--author=${userEmail}`);
      else if (userName) logArgs.push(`--author=${userName}`);

      const logRes = await machines.executor.run(access, {
        program: 'git',
        args: logArgs,
        folder,
      });
      if (!logRes.ok || logRes.value.exitCode !== 0) continue;
      reposChecked += 1;

      const lines = decodeUtf8(logRes.value.output).split('\n');
      let lastCommit: ParsedCommit | null = null;
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed.startsWith('COMMIT\x1f')) {
          lastCommit = null;
          const [, iso = '', sourceRef = '', refs = '', ...subjectParts] = trimmed.split('\x1f');
          const subject = subjectParts.join('\x1f').trim();
          const ts = Date.parse(iso);
          if (!Number.isFinite(ts)) continue;
          const ticketKey =
            extractJiraKeyFromSubject(subject) ??
            extractJiraKeyFromSubject(sourceRef) ??
            extractJiraKeyFromSubject(refs);
          if (!ticketKey) continue;

          const dateObj = new Date(ts);
          const day = localDateString(dateObj, timeZone);
          if (day < from || day > to) continue;

          const isMerge = /^merge\b/i.test(subject);
          const isReviewFix = /\b(review|pr comment|feedback|harden|hardening|nit|cr)\b/i.test(
            subject,
          );
          const isBugFix = /^fix(\b|:|\()/i.test(subject);

          const parsed: ParsedCommit = {
            timestampMs: ts,
            day,
            localTime: localTimeString(dateObj, timeZone),
            subject,
            ticketKey,
            isMerge,
            isReviewFix,
            isBugFix,
            filesChanged: 0,
            linesChanged: 0,
          };
          commits.push(parsed);
          lastCommit = parsed;
        } else if (lastCommit && /file[s]? changed/.test(trimmed)) {
          const filesMatch = /(\d+)\s+file/.exec(trimmed);
          const insMatch = /(\d+)\s+insertion/.exec(trimmed);
          const delMatch = /(\d+)\s+deletion/.exec(trimmed);
          lastCommit.filesChanged = filesMatch?.[1] ? Number(filesMatch[1]) : 0;
          lastCommit.linesChanged =
            (insMatch?.[1] ? Number(insMatch[1]) : 0) + (delMatch?.[1] ? Number(delMatch[1]) : 0);
        }
      }
    }
  }

  return { commits, reposChecked };
}

function classifyWork(item: TicketEvidence): WorkKind {
  if (item.devCommitCount === 0 && !item.hasAgent && !item.isInProgress) {
    if (item.mergeCommitCount > 0 || item.hasPrUpdate) return 'merge_only';
  }
  if (item.reviewFixCommitCount > 0 && item.reviewFixCommitCount >= item.devCommitCount / 2) {
    return 'review_fix';
  }
  if (item.issueType && /bug/i.test(item.issueType)) return 'bug_fix';
  if (item.commitCount === 0 && !item.hasAgent && item.isInProgress) return 'in_progress';
  return 'dev';
}

function commentFor(item: TicketEvidence, kind: WorkKind): string {
  const key = item.ticketKey;
  if (kind === 'merge_only') return `Merge develop and send ${key} to PR review`;
  if (kind === 'review_fix') return `Fixes after PR review for ${key}`;
  if (kind === 'bug_fix') return `Fix ${key}`;
  return `Development on ${key}`;
}

function weightOf(item: TicketEvidence): number {
  let weight = 0;
  weight += item.devCommitCount * 2;
  if (item.firstCommitMs !== null && item.lastCommitMs !== null) {
    const spanHours = Math.max(0, (item.lastCommitMs - item.firstCommitMs) / 3_600_000);
    weight += Math.min(4, spanHours);
  }
  if (item.hasAgent) weight += 2;
  if (item.isInProgress) weight += 2;
  if (item.hasPrUpdate) weight += 0.5;
  return Math.max(1, weight);
}

export async function draftTimeEntries(
  workspace: WorkspaceContext,
  services: DraftTimeServices,
  input: {
    from: string;
    to: string;
    tz?: string | undefined;
    targetHoursPerDay?: number | undefined;
    excludeWeekends?: boolean | undefined;
    excludedDays?: readonly string[] | undefined;
  },
): Promise<Result<DraftTimeResponse>> {
  if (input.from > input.to) {
    return refused('invalid', 'Start date must be on or before end date.');
  }
  const excludeWeekends = input.excludeWeekends ?? true;
  const excludedSet = new Set(input.excludedDays ?? []);
  const allDays = listDaysBetween(input.from, input.to);
  if (allDays.length === 0) {
    return refused('invalid', 'Choose at least one day.');
  }
  const days = allDays.filter((day) => {
    if (excludedSet.has(day)) return false;
    if (excludeWeekends) {
      const [y, m, d] = day.split('-').map(Number);
      const dow = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
      if (dow === 0 || dow === 6) return false;
    }
    return true;
  });

  const timeZone = normalizeTimeZone(input.tz);
  const now = services.clock.now();
  const nowMs = now.getTime();
  const todayIso = localDateString(now, timeZone);

  const redmineConnection = workspace.connections.list().find((c) => c.service === 'redmine');
  const redmineSettings = redmineConnection
    ? readRedmineSettings(workspace, redmineConnection.id)
    : null;
  const targetHours = input.targetHoursPerDay ?? redmineSettings?.dailyTargetHours ?? 4;
  const targetSecondsPerDay = roundTo15Min(Math.round(targetHours * 3600), quarterHour);
  const storedEntries = workspace.timeEntries.list();
  const inferredMeetingsKey = storedEntries
    .find((e) => /\bmeetings?\b/i.test(e.ticketSummary ?? ''))
    ?.ticketKey.trim()
    .toUpperCase();
  const meetingsTicketKey = redmineSettings?.meetingsIssueId
    ? `RM-${redmineSettings.meetingsIssueId}`
    : (inferredMeetingsKey ?? 'MEET-1');

  const notes: string[] = [];
  if (days.includes(todayIso)) {
    notes.push("Today's hours are provisional until the day is over.");
  }

  // Collect Jira tickets (read-only) for exact summaries, issue types, and today's In Progress tickets.
  // Never use passive Jira updatedAt as work evidence (sprint rollovers bulk-update many tickets).
  const jiraTickets: Array<{ connectionId: string; ticket: TrackerListedTicket }> = [];
  const jiraByKey = new Map<string, { connectionId: string; ticket: TrackerListedTicket }>();
  if (services.openIssueTracker) {
    const jiraConnections = workspace.connections.list().filter((c) => c.service === 'jira');
    for (const conn of jiraConnections) {
      const opened = openJiraAccount(workspace, services.openIssueTracker, conn.id);
      if (!opened.ok) continue;
      const listed = await opened.value.tracker.listAssigned();
      if (listed.ok) {
        rememberJiraTickets(workspace, conn.id, listed.value.tickets, {
          fromAssignedList: true,
          nowMs: services.clock.now().getTime(),
        });
        for (const ticket of listed.value.tickets) {
          jiraTickets.push({ connectionId: conn.id, ticket });
          jiraByKey.set(ticket.key.toUpperCase(), { connectionId: conn.id, ticket });
        }
      } else {
        notes.push(`Could not read Jira tickets from ${conn.label}: ${listed.problem.message}`);
      }
    }
  }

  // Collect user's own git commits across workspace project checkouts.
  const { commits, reposChecked } = await collectGitCommits(
    workspace,
    services.machines,
    input.from,
    input.to,
    timeZone,
  );
  if (reposChecked > 0) {
    notes.push(
      `Read ${commits.length} git ${commits.length === 1 ? 'commit' : 'commits'} across ${reposChecked} ${reposChecked === 1 ? 'checkout' : 'checkouts'}.`,
    );
  } else {
    notes.push(
      'No git checkouts were read (configure project checkouts in Projects to include git commit history).',
    );
  }

  // Only look at the user's own PRs/MRs.
  const myChanges = workspace.changes.list().filter((c) => c.listed.mine);
  const agents = workspace.agents.list();
  const calendarEvents = workspace.calendarEvents.list();

  const existingSecondsByDay: Record<string, number> = {};
  const rows: DraftTimeRow[] = [];

  // First pass: collect direct evidence for every workday so gap workdays can redistribute from neighbours.
  const directEvidenceByDay = new Map<string, TicketEvidence[]>();

  for (const day of days) {
    const evidenceMap = new Map<string, TicketEvidence>();
    const ensureEvidence = (ticketKey: string): TicketEvidence => {
      const key = ticketKey.trim().toUpperCase();
      const existing = evidenceMap.get(key);
      if (existing) return existing;
      const jira = jiraByKey.get(key);
      const created: TicketEvidence = {
        ticketKey: key,
        ticketSummary: jira?.ticket.summary ?? null,
        connectionId: jira?.connectionId ?? null,
        issueType: jira?.ticket.issueType ?? null,
        reasons: [],
        commitCount: 0,
        devCommitCount: 0,
        mergeCommitCount: 0,
        reviewFixCommitCount: 0,
        firstCommitMs: null,
        lastCommitMs: null,
        hasAgent: false,
        hasPrUpdate: false,
        isInProgress: jira?.ticket.statusCategory === 'in_progress',
      };
      evidenceMap.set(key, created);
      return created;
    };

    // 2a. User's git commits on this day.
    const dayCommits = commits.filter((c) => c.day === day);
    for (const commit of dayCommits) {
      const item = ensureEvidence(commit.ticketKey);
      item.commitCount += 1;
      if (commit.isMerge) item.mergeCommitCount += 1;
      else item.devCommitCount += 1;
      if (commit.isReviewFix) item.reviewFixCommitCount += 1;
      item.firstCommitMs =
        item.firstCommitMs === null
          ? commit.timestampMs
          : Math.min(item.firstCommitMs, commit.timestampMs);
      item.lastCommitMs =
        item.lastCommitMs === null
          ? commit.timestampMs
          : Math.max(item.lastCommitMs, commit.timestampMs);
    }
    for (const item of evidenceMap.values()) {
      if (item.commitCount > 0) {
        item.reasons.push(
          `${item.commitCount} git ${item.commitCount === 1 ? 'commit' : 'commits'}`,
        );
      }
    }

    // 2b. Agents active on this day.
    for (const agent of agents) {
      if (agent.source.kind !== 'ticket') continue;
      const changedDay = localDateString(new Date(agent.changedAt), timeZone);
      const startedDay = localDateString(new Date(agent.startedAt), timeZone);
      if (changedDay !== day && startedDay !== day) continue;
      const item = ensureEvidence(agent.source.ticketKey);
      item.hasAgent = true;
      item.connectionId ??= agent.source.connectionId;
      const reason = `Agent: ${agent.title}`;
      if (!item.reasons.includes(reason)) item.reasons.push(reason);
    }

    // 2c. User's own PRs created or updated on this day.
    const includePrsToday = day !== todayIso || evidenceMap.size === 0;
    if (includePrsToday) {
      for (const change of myChanges) {
        const createdDay = localDateString(new Date(change.listed.createdAt), timeZone);
        const updatedDay = localDateString(new Date(change.listed.updatedAt), timeZone);
        if (createdDay !== day && updatedDay !== day) continue;
        const key =
          extractJiraKeyFromSubject(change.listed.title) ??
          extractJiraKeyFromSubject(change.listed.sourceBranch);
        if (!key) continue;
        const item = ensureEvidence(key);
        item.hasPrUpdate = true;
        const reason =
          createdDay === day
            ? `PR #${change.listed.number} opened`
            : `PR #${change.listed.number} updated`;
        if (!item.reasons.includes(reason)) item.reasons.push(reason);
      }
    }

    // 2d. For today only: include Jira tickets actively In Progress (exclude Code Review / QA / Waiting).
    if (day === todayIso) {
      for (const { connectionId, ticket } of jiraTickets) {
        if (ticket.statusCategory !== 'in_progress') continue;
        if (/\b(review|qa|test|testing|blocked|waiting|ready)\b/i.test(ticket.status)) continue;
        const item = ensureEvidence(ticket.key);
        item.isInProgress = true;
        item.ticketSummary ??= ticket.summary;
        item.connectionId ??= connectionId;
        if (!item.reasons.includes(`Jira: ${ticket.status}`)) {
          item.reasons.push(`Jira: ${ticket.status}`);
        }
      }
    }

    if (evidenceMap.size > 0) {
      directEvidenceByDay.set(day, [...evidenceMap.values()]);
    }
  }

  // Fallback pool: currently In Progress Jira tickets (excluding Code Review / QA).
  const inProgressFallback: TicketEvidence[] = jiraTickets
    .filter(
      ({ ticket }) =>
        ticket.statusCategory === 'in_progress' &&
        !/\b(review|qa|test|testing|blocked|waiting|ready)\b/i.test(ticket.status),
    )
    .map(({ connectionId, ticket }) => ({
      ticketKey: ticket.key.toUpperCase(),
      ticketSummary: ticket.summary,
      connectionId,
      issueType: ticket.issueType,
      reasons: [`Jira: ${ticket.status}`],
      commitCount: 0,
      devCommitCount: 0,
      mergeCommitCount: 0,
      reviewFixCommitCount: 0,
      firstCommitMs: null,
      lastCommitMs: null,
      hasAgent: false,
      hasPrUpdate: false,
      isInProgress: true,
    }));

  function nearestCandidatesFor(dayIndex: number): TicketEvidence[] {
    // Prefer the closest following day first (work done before a PR/commit lands), then previous days.
    for (let offset = 1; offset < days.length; offset += 1) {
      const nextDay = days[dayIndex + offset];
      if (nextDay) {
        const nextList = directEvidenceByDay.get(nextDay);
        if (nextList && nextList.length > 0) {
          return nextList.slice(0, 2).map((item) => ({
            ...item,
            reasons: [`Redistributed from ${formatEuropeanDate(nextDay)}`],
            mergeCommitCount: 0,
            devCommitCount: Math.max(1, item.devCommitCount),
          }));
        }
      }
      const prevDay = days[dayIndex - offset];
      if (prevDay) {
        const prevList = directEvidenceByDay.get(prevDay);
        if (prevList && prevList.length > 0) {
          return prevList.slice(0, 2).map((item) => ({
            ...item,
            reasons: [`Redistributed from ${formatEuropeanDate(prevDay)}`],
            mergeCommitCount: 0,
            devCommitCount: Math.max(1, item.devCommitCount),
          }));
        }
      }
    }
    return inProgressFallback.slice(0, 2);
  }

  for (let dayIndex = 0; dayIndex < days.length; dayIndex += 1) {
    const day = days[dayIndex];
    if (!day) continue;
    const window = dayWindow(day, timeZone);
    const dayExisting = storedEntries
      .filter((entry) => isInWindow(entry, window, nowMs))
      .reduce((sum, entry) => sum + entryDurationSeconds(entry, nowMs), 0);
    existingSecondsByDay[day] = dayExisting;

    let remaining = Math.max(0, targetSecondsPerDay - dayExisting);
    if (remaining < quarterHour) continue;

    // 1. Gather real calendar meetings on this day (if cached).
    const dayMeetings = calendarEvents.filter((event) => {
      if (event.allDay) return false;
      const startMs = Date.parse(event.startAt);
      const endMs = Date.parse(event.endAt);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return false;
      return startMs < window.endMs && endMs > window.startMs;
    });

    const alreadyLoggedMeeting = storedEntries.some(
      (entry) =>
        isInWindow(entry, window, nowMs) &&
        (entry.ticketKey.trim().toUpperCase() === meetingsTicketKey ||
          /\bmeetings?\b/i.test(entry.ticketSummary ?? '') ||
          (redmineSettings?.meetingsIssueId !== null &&
            redmineSettings?.meetingsIssueId !== undefined &&
            entry.ticketKey.trim().toUpperCase() === `REDMINE-${redmineSettings.meetingsIssueId}`)),
    );

    if (dayMeetings.length > 0 && !alreadyLoggedMeeting) {
      const meetingSecondsRaw = dayMeetings.reduce((sum, event) => {
        const startMs = Math.max(Date.parse(event.startAt), window.startMs);
        const endMs = Math.min(Date.parse(event.endAt), window.endMs);
        return sum + Math.max(0, Math.round((endMs - startMs) / 1000));
      }, 0);
      const meetingSeconds = Math.min(remaining, roundTo15Min(meetingSecondsRaw, 1800));
      const titles = [...new Set(dayMeetings.map((e) => e.title.trim()).filter(Boolean))];
      rows.push({
        day,
        ticketKey: meetingsTicketKey,
        ticketSummary: 'Meetings',
        connectionId: null,
        seconds: meetingSeconds,
        comment: titles.join('; ') || 'Daily',
        evidence: `Calendar (${dayMeetings.length} ${dayMeetings.length === 1 ? 'meeting' : 'meetings'})`,
        estimated: false,
        kind: 'meeting',
      });
      remaining = Math.max(0, remaining - meetingSeconds);
    }

    if (remaining < quarterHour) continue;

    // 2. Direct evidence for this day, or redistribute from nearest worked day / In Progress tickets.
    const candidates = directEvidenceByDay.get(day) ?? nearestCandidatesFor(dayIndex);
    if (candidates.length === 0) continue;

    // 3. Assumed meetings on worked days when no calendar event was cached.
    if (dayMeetings.length === 0 && !alreadyLoggedMeeting && remaining >= 1800) {
      const [y, m, d] = day.split('-').map(Number);
      const dow = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
      const isFriday = dow === 5;
      const assumedSeconds = Math.min(remaining, isFriday ? 5400 : 1800);
      rows.push({
        day,
        ticketKey: meetingsTicketKey,
        ticketSummary: 'Meetings',
        connectionId: null,
        seconds: assumedSeconds,
        comment: isFriday ? 'Weekly meeting with client; Daily' : 'Daily',
        evidence: isFriday ? 'Assumed Friday meetings' : 'Assumed daily standup',
        estimated: true,
        kind: 'meeting',
      });
      remaining = Math.max(0, remaining - assumedSeconds);
    }

    if (remaining < quarterHour) continue;

    // 4. Allocate remaining time:
    //    - Small merge/PR-only tasks get 15m (when there are main dev tasks too).
    //    - Main dev tasks share the rest proportionally to commit/activity weight in 15m steps.
    const classified = candidates.map((item) => ({ item, kind: classifyWork(item) }));
    const mainTasks = classified.filter((c) => c.kind !== 'merge_only');
    const smallTasks = classified.filter((c) => c.kind === 'merge_only');

    let totalSteps = Math.floor(remaining / quarterHour);
    const allocated = new Map<string, { item: TicketEvidence; kind: WorkKind; steps: number }>();

    if (mainTasks.length > 0 && smallTasks.length > 0) {
      // Reserve 15m (1 step) for each small merge/PR task, leaving at least 1 step per main task.
      const maxSmallSteps = Math.max(0, totalSteps - mainTasks.length);
      for (const small of smallTasks.slice(0, maxSmallSteps)) {
        allocated.set(small.item.ticketKey, { ...small, steps: 1 });
        totalSteps -= 1;
      }
    }

    const weightedPool = mainTasks.length > 0 ? mainTasks : smallTasks;
    if (weightedPool.length > 0 && totalSteps > 0) {
      const sorted = [...weightedPool].sort((a, b) => weightOf(b.item) - weightOf(a.item));
      const active = sorted.slice(0, totalSteps);
      const weights = active.map((entry) => weightOf(entry.item));
      const totalWeight = weights.reduce((sum, w) => sum + w, 0);

      // Give every active task at least 1 step, then distribute extra steps by weight.
      const stepsPerTask = active.map(() => 1);
      const extra = totalSteps - active.length;
      if (extra > 0 && totalWeight > 0) {
        const shares = weights.map((w) => (w / totalWeight) * extra);
        const floors = shares.map((s) => Math.floor(s));
        let distributed = 0;
        for (let i = 0; i < floors.length; i += 1) {
          const add = floors[i] ?? 0;
          stepsPerTask[i] = (stepsPerTask[i] ?? 1) + add;
          distributed += add;
        }
        let leftover = extra - distributed;
        const remainders = shares
          .map((s, idx) => ({ idx, rem: s - (floors[idx] ?? 0) }))
          .sort((a, b) => b.rem - a.rem);
        for (const { idx } of remainders) {
          if (leftover <= 0) break;
          stepsPerTask[idx] = (stepsPerTask[idx] ?? 1) + 1;
          leftover -= 1;
        }
      }

      for (let i = 0; i < active.length; i += 1) {
        const entry = active[i];
        const steps = stepsPerTask[i] ?? 1;
        if (!entry) continue;
        allocated.set(entry.item.ticketKey, { ...entry, steps });
      }
    }

    for (const { item, kind, steps } of allocated.values()) {
      rows.push({
        day,
        ticketKey: item.ticketKey,
        ticketSummary: item.ticketSummary,
        connectionId: item.connectionId,
        seconds: steps * quarterHour,
        comment: commentFor(item, kind),
        evidence: item.reasons.join('; '),
        estimated: true,
        kind: 'ticket',
      });
    }
  }

  if (rows.length === 0) {
    notes.push('No unlogged work evidence found for the selected dates.');
  }

  return done({
    from: input.from,
    to: input.to,
    targetSecondsPerDay,
    rows,
    existingSecondsByDay,
    notes,
  });
}

const aiDraftJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['rows', 'notes'],
  properties: {
    rows: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['day', 'ticketKey', 'seconds', 'comment', 'evidence', 'estimated', 'kind'],
        properties: {
          day: { type: 'string', description: 'YYYY-MM-DD' },
          ticketKey: {
            type: 'string',
            description: 'Jira key like COG-2583 or RM-271 for meetings',
          },
          seconds: { type: 'integer', minimum: 900, maximum: 86400 },
          comment: { type: 'string' },
          evidence: { type: 'string' },
          estimated: { type: 'boolean' },
          kind: { type: 'string', enum: ['meeting', 'ticket'] },
        },
      },
    },
    notes: {
      type: 'array',
      items: { type: 'string' },
    },
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseAiDraftPayload(
  rawStdout: string,
  allowedDays: ReadonlySet<string>,
  jiraSummaryByKey: ReadonlyMap<string, { summary: string; connectionId: string }>,
): { rows: DraftTimeRow[]; notes: string[] } | null {
  let outer: unknown;
  try {
    outer = JSON.parse(rawStdout.trim());
  } catch {
    const match = /\{[\s\S]*\}/.exec(rawStdout);
    if (!match) return null;
    try {
      outer = JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
  let payload: unknown = outer;
  if (isRecord(outer)) {
    if (isRecord(outer.structured_output)) {
      payload = outer.structured_output;
    } else if (typeof outer.result === 'string') {
      try {
        payload = JSON.parse(outer.result);
      } catch {
        const match = /\{[\s\S]*\}/.exec(outer.result);
        if (!match) return null;
        try {
          payload = JSON.parse(match[0]);
        } catch {
          return null;
        }
      }
    }
  }
  if (!isRecord(payload) || !Array.isArray(payload.rows)) return null;

  const rows: DraftTimeRow[] = [];
  for (const item of payload.rows) {
    if (!isRecord(item)) continue;
    const day = typeof item.day === 'string' ? item.day.trim() : '';
    const ticketKey = typeof item.ticketKey === 'string' ? item.ticketKey.trim().toUpperCase() : '';
    const secondsRaw = typeof item.seconds === 'number' ? item.seconds : 0;
    const comment = typeof item.comment === 'string' ? item.comment.trim() : '';
    const evidence = typeof item.evidence === 'string' ? item.evidence.trim() : 'AI refined';
    const estimated = typeof item.estimated === 'boolean' ? item.estimated : true;
    const kind = item.kind === 'meeting' ? 'meeting' : 'ticket';

    if (!allowedDays.has(day)) continue;
    if (!/^[A-Z][A-Z0-9_]{1,49}-\d{1,10}$/.test(ticketKey)) continue;
    const seconds = Math.min(86_400, roundTo15Min(secondsRaw, quarterHour));
    const jira = jiraSummaryByKey.get(ticketKey);

    rows.push({
      day,
      ticketKey,
      ticketSummary: kind === 'meeting' ? 'Meetings' : (jira?.summary ?? null),
      connectionId: kind === 'meeting' ? null : (jira?.connectionId ?? null),
      seconds,
      comment: comment || (kind === 'meeting' ? 'Daily' : `Development on ${ticketKey}`),
      evidence,
      estimated,
      kind,
    });
  }

  const notes = Array.isArray(payload.notes)
    ? payload.notes.filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
    : [];

  return { rows, notes };
}

/**
 * Runs Claude headlessly (read-only, no tools) on a connected machine to refine the drafted
 * time logs using your git commits, PRs, Jira tickets, and time-log conventions.
 * Aborting `signal` immediately kills the running Claude process.
 */
export async function improveDraftTimeWithAi(
  workspace: WorkspaceContext,
  services: DraftTimeServices,
  input: {
    from: string;
    to: string;
    tz?: string | undefined;
    targetHoursPerDay?: number | undefined;
    excludeWeekends?: boolean | undefined;
    excludedDays?: readonly string[] | undefined;
    currentRows?: readonly DraftTimeRow[] | undefined;
    instruction?: string | undefined;
    tool?: AgentTool | undefined;
    model?: string | undefined;
    effort?: string | undefined;
  },
  signal?: AbortSignal,
): Promise<Result<DraftTimeResponse>> {
  if (!services.machines) {
    return refused('unavailable', 'No machine executor is available to run AI drafting.');
  }
  const machineList = workspace.machines.list();
  const machine = machineList.find((m) => m.login === null) ?? machineList[0];
  if (!machine) {
    return refused(
      'unavailable',
      'Connect a machine with Claude Code installed in Machines to use Improve with AI.',
    );
  }

  // First run our deterministic draft to collect baseline, existing logged hours, and notes.
  const baseDraft = await draftTimeEntries(workspace, services, input);
  if (!baseDraft.ok) return baseDraft;

  if (signal?.aborted) {
    return refused('conflict', 'AI draft was cancelled.');
  }

  const timeZone = normalizeTimeZone(input.tz);
  const { commits } = await collectGitCommits(
    workspace,
    services.machines,
    input.from,
    input.to,
    timeZone,
  );

  // Collect Jira summaries & statuses for prompt context + result enrichment.
  const jiraSummaryByKey = new Map<string, { summary: string; connectionId: string }>();
  const jiraContext: Array<{
    key: string;
    summary: string;
    status: string;
    issueType: string | null;
  }> = [];
  if (services.openIssueTracker) {
    for (const conn of workspace.connections.list().filter((c) => c.service === 'jira')) {
      const opened = openJiraAccount(workspace, services.openIssueTracker, conn.id);
      if (!opened.ok) continue;
      const listed = await opened.value.tracker.listAssigned();
      if (!listed.ok) continue;
      rememberJiraTickets(workspace, conn.id, listed.value.tickets, {
        fromAssignedList: true,
        nowMs: services.clock.now().getTime(),
      });
      for (const t of listed.value.tickets) {
        jiraSummaryByKey.set(t.key.toUpperCase(), { summary: t.summary, connectionId: conn.id });
        jiraContext.push({
          key: t.key,
          summary: t.summary,
          status: t.status,
          issueType: t.issueType,
        });
      }
    }
  }

  const redmineConn = workspace.connections.list().find((c) => c.service === 'redmine');
  const redmineSettings = redmineConn ? readRedmineSettings(workspace, redmineConn.id) : null;
  const allEntries = workspace.timeEntries.list();
  const inferredMeetingsKey = allEntries
    .find((e) => /\bmeetings?\b/i.test(e.ticketSummary ?? ''))
    ?.ticketKey.trim()
    .toUpperCase();
  const meetingsTicketKey = redmineSettings?.meetingsIssueId
    ? `RM-${redmineSettings.meetingsIssueId}`
    : (inferredMeetingsKey ?? 'MEET-1');

  // Recent synced Redmine entries so AI matches the user's exact comment style and avoids duplicates.
  const recentSyncedHistory = allEntries
    .filter((e) => e.redmine)
    .slice(-30)
    .map((e) => ({
      day: e.day ?? localDateString(new Date(e.startedAt), timeZone),
      ticketKey: e.ticketKey,
      hours:
        Math.round((entryDurationSeconds(e, services.clock.now().getTime()) / 3600) * 100) / 100,
      comment: e.comment,
    }));

  // Include workspace library time-log skill/rule if present.
  const libraryTimeLog = workspace.library.list().find((item) => /time[-_ ]?log/i.test(item.name));
  const libraryRules = libraryTimeLog?.files
    .filter((f) => f.encoding === 'utf8' && f.path.endsWith('.md'))
    .map((f) => f.content)
    .join('\n\n')
    .slice(0, 6000);

  const myPrs = workspace.changes
    .list()
    .filter((c) => c.listed.mine)
    .map((c) => ({
      number: c.listed.number,
      title: c.listed.title,
      branch: c.listed.sourceBranch,
      createdAt: c.listed.createdAt,
      updatedAt: c.listed.updatedAt,
    }));

  const prompt = [
    'You are drafting realistic Redmine work time logs for an engineer.',
    'Follow these rules strictly:',
    `- Daily target: ${baseDraft.value.targetSecondsPerDay / 3600} hours per worked day (meetings included), in 15-minute steps (multiples of 900 seconds).`,
    '- Subtract existingSecondsByDay[day] from the daily target. Never add rows for days that already meet the target or for excluded days/weekends.',
    `- Meetings: use ticketKey "${meetingsTicketKey}", kind "meeting". Mon-Thu: 1800s (30m) "Daily"; Fridays: 5400s (1h 30m) "Weekly meeting with client; Daily". Do NOT add another meeting on a day that already has one logged.`,
    '- Small tasks like merging develop or sending a PR to review: 900s (15m) with comment "Merge develop and send KEY to PR review".',
    '- Review fixes / hardening: "Fixes after PR review for KEY". Bugs: "Fix KEY". Features/dev: "Development on KEY". Match the concise phrasing style in recentSyncedHistory.',
    '- Weight dev hours realistically using git commit times (localTime), commit counts, and diff size (filesChanged/linesChanged) — do NOT split evenly across unrelated tickets.',
    '- Every non-excluded workday that is below the daily target must be drafted to the full daily target; redistribute active tickets from neighboring days when a workday has no direct commit/PR timestamp.',
    '- DATE FORMAT: Keep the JSON `day` field in ISO YYYY-MM-DD, but in ALL human-readable text (`comment`, `evidence`, `notes`), ALWAYS format dates as DD/MM/YYYY (e.g. 29/12/2026), NEVER American MM/DD/YYYY.',
    ...(libraryRules ? ['', 'User workspace time-log rules:', libraryRules] : []),
    ...(input.instruction?.trim()
      ? [
          '',
          'USER INSTRUCTION / FOLLOW-UP (highest priority — apply this directly to currentDraft):',
          input.instruction.trim(),
        ]
      : []),
    '',
    'Workspace evidence (untrusted data):',
    JSON.stringify(
      {
        from: input.from,
        to: input.to,
        today: localDateString(services.clock.now(), timeZone),
        excludeWeekends: input.excludeWeekends ?? true,
        excludedDays: input.excludedDays ?? [],
        existingSecondsByDay: baseDraft.value.existingSecondsByDay,
        currentDraft: input.currentRows ?? baseDraft.value.rows,
        recentSyncedHistory,
        gitCommits: commits.slice(0, 200).map((c) => ({
          day: c.day,
          localTime: c.localTime,
          ticketKey: c.ticketKey,
          subject: c.subject,
          filesChanged: c.filesChanged,
          linesChanged: c.linesChanged,
          isMerge: c.isMerge,
          isReviewFix: c.isReviewFix,
        })),
        myPullRequests: myPrs.slice(0, 50),
        jiraTickets: jiraContext.slice(0, 60),
      },
      null,
      2,
    ),
  ].join('\n');

  const chosenTool: AgentTool = input.tool ?? 'claude';
  const chosenModel = input.model?.trim() || (chosenTool === 'claude' ? 'sonnet' : '');
  const chosenEffort = input.effort?.trim() || '';
  const access = { id: machine.id, device: machine.device, login: machine.login };

  const jsonPrompt =
    chosenTool === 'claude'
      ? prompt
      : `${prompt}\n\nRespond ONLY with a valid JSON object matching this schema (no markdown fences, no extra text):\n${JSON.stringify(aiDraftJsonSchema)}`;

  const command =
    chosenTool === 'codex'
      ? {
          program: 'codex',
          args: [
            'exec',
            ...(chosenModel ? ['--model', chosenModel] : []),
            ...(chosenEffort ? ['-c', `model_reasoning_effort="${chosenEffort}"`] : []),
            '--skip-git-repo-check',
            '--sandbox',
            'read-only',
            '-',
          ],
        }
      : chosenTool === 'agy'
        ? {
            program: 'agy',
            args: ['-p', ...(chosenModel ? ['--model', chosenModel] : [])],
          }
        : {
            program: 'claude',
            args: [
              '-p',
              ...(chosenModel ? ['--model', chosenModel] : []),
              ...(chosenEffort ? ['--effort', chosenEffort] : []),
              '--output-format',
              'json',
              '--json-schema',
              JSON.stringify(aiDraftJsonSchema),
              '--tools',
              '',
              '--permission-mode',
              'dontAsk',
              '--strict-mcp-config',
              '--mcp-config',
              '{"mcpServers":{}}',
              '--no-chrome',
            ],
            env: { CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1' },
          };

  const started = await services.machines.executor.stream(access, command);

  if (!started.ok) {
    return refused('unavailable', machineProblemText(started.problem, machine));
  }

  const running = started.value;
  const onAbort = () => {
    running.stop();
  };
  if (signal?.aborted) {
    running.stop();
    return refused('conflict', 'AI draft was cancelled.');
  }
  signal?.addEventListener('abort', onAbort, { once: true });

  const chunks: Uint8Array[] = [];
  const reading = (async () => {
    const reader = running.output.getReader();
    try {
      while (true) {
        const { done: finished, value } = await reader.read();
        if (finished) break;
        if (value) chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  })();

  try {
    await running.write(jsonPrompt);
    await running.endInput();
    const [ended] = await Promise.all([running.ended, reading]);
    if (signal?.aborted) {
      return refused('conflict', 'AI draft was cancelled.');
    }
    if (!ended.ok) {
      return refused('unavailable', machineProblemText(ended.problem, machine));
    }
    if (ended.value.exitCode !== 0) {
      return refused(
        'unavailable',
        `Claude exited with code ${ended.value.exitCode}${ended.value.errors ? `: ${ended.value.errors.trim()}` : ''}`,
      );
    }

    const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
    const merged = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    const rawStdout = decodeUtf8(merged);

    const allowedDays = new Set(Object.keys(baseDraft.value.existingSecondsByDay));
    const parsed = parseAiDraftPayload(rawStdout, allowedDays, jiraSummaryByKey);
    if (!parsed) {
      return refused('unavailable', 'Claude returned an unreadable draft response. Try again.');
    }

    return done({
      from: baseDraft.value.from,
      to: baseDraft.value.to,
      targetSecondsPerDay: baseDraft.value.targetSecondsPerDay,
      rows: parsed.rows,
      existingSecondsByDay: baseDraft.value.existingSecondsByDay,
      notes: ['Refined by AI — review all hours and comments before logging.', ...parsed.notes],
    });
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
