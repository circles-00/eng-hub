import type {
  Agent,
  AgentState,
  AllWorkspacesTodayItem,
  AllWorkspacesTodayResponse,
  TodayActiveAgent,
  TodayMyChangeAttention,
  TodayMyChangeComment,
  TodayMyChangeItem,
  TodayResponse,
  TodayReviewItem,
  UserQuestion,
} from '@eng/contracts';
import { type WorkspaceContext, WorkspaceDamaged } from '../ports/workspace-context';
import { readTodayScheduleEvents } from './calendars';
import { listDayNotes } from './notes';
import {
  dayWindow,
  entryDurationSeconds,
  isInWindow,
  localDateString,
  normalizeTimeZone,
} from './time-math';
import { readRunningTimer, type TimerServices } from './timer';

export interface TodayServices extends TimerServices {
  listAgents: (workspace: WorkspaceContext) => Agent[];
  /** What was asked through the hub's tools and waits for an answer. */
  listQuestions: (workspace: WorkspaceContext) => UserQuestion[];
}

/** Only what the hub knows itself. The browser asks for each Jira site's tickets on its own. */
export function readToday(
  services: TodayServices,
  workspace: WorkspaceContext,
  query: { tz?: string | undefined },
): TodayResponse {
  const timeZone = normalizeTimeZone(query.tz);
  const todayDate = localDateString(services.clock.now(), timeZone);

  const openNotes = listDayNotes(workspace, { includeResolved: false });
  const followUpsDue = openNotes.filter(
    (note) => note.followUpDate !== null && note.followUpDate <= todayDate,
  );
  const dueIds = new Set(followUpsDue.map((note) => note.id));
  const blockers = openNotes.filter((note) => note.kind === 'blocker' && !dueIds.has(note.id));

  const runningTimer = readRunningTimer(services);
  const nowMs = services.clock.now().getTime();
  const window = dayWindow(todayDate, timeZone);
  const todayLoggedSeconds = workspace.timeEntries
    .list()
    .filter((entry) => isInWindow(entry, window, nowMs))
    .reduce((sum, entry) => sum + entryDurationSeconds(entry, nowMs), 0);

  const { reviewsAwaiting, forgeSources } = readReviewsAwaiting(workspace);
  const { myChangesActivity, allMyChangesCount } = readMyChangesActivity(workspace);
  const allAgents = services.listAgents(workspace);
  const activeAgents: TodayActiveAgent[] = allAgents
    .filter(({ state }) => state === 'working' || state === 'starting')
    .map(({ id, title, state, tool, device, repository, folder, doing, changedAt }) => ({
      id,
      title,
      state,
      tool,
      device,
      repository,
      folder,
      doing,
      changedAt,
    }));
  const schedule = readTodayScheduleEvents(workspace, window.startMs, window.endMs);

  return {
    date: todayDate,
    needsYou: {
      agents: agentsThatNeedYou(allAgents),
      questions: services.listQuestions(workspace),
      followUpsDue,
      blockers,
    },
    runningTimer,
    todayLoggedSeconds,
    reviewsAwaiting,
    myChangesActivity,
    allMyChangesCount,
    activeAgents,
    schedule,
    forgeSources,
    openNotes,
  };
}

/**
 * Optional read-only "All workspaces" Today view (DY-8).
 * Returns ONLY counts and titles grouped by workspace; no write actions or bodies are exposed.
 */
export function readAllWorkspacesToday(
  services: TodayServices,
  query: { tz?: string | undefined },
): AllWorkspacesTodayResponse {
  const timeZone = normalizeTimeZone(query.tz);
  const todayDate = localDateString(services.clock.now(), timeZone);
  const activeWorkspaces = services.workspaces.list().filter((workspace) => !workspace.archived);
  const runningTimer = readRunningTimer(services);

  const items: AllWorkspacesTodayItem[] = activeWorkspaces.map((workspace) => {
    let context: WorkspaceContext;
    try {
      context = services.contexts.open(workspace.id);
    } catch (error) {
      if (error instanceof WorkspaceDamaged) {
        return {
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          workspaceColour: workspace.colour,
          damaged: true,
          counts: {
            needsYou: 0,
            blockers: 0,
            followUpsDue: 0,
            reviewsAwaiting: 0,
            timerRunning: false,
          },
          titles: {
            needsYou: [],
            reviewsAwaiting: [],
            timerTicket: null,
          },
          problem: 'Workspace database is missing or damaged.',
        };
      }
      throw error;
    }

    const openNotes = listDayNotes(context, { includeResolved: false });
    const followUpsDue = openNotes.filter(
      (note) => note.followUpDate !== null && note.followUpDate <= todayDate,
    );
    const dueIds = new Set(followUpsDue.map((note) => note.id));
    const blockers = openNotes.filter((note) => note.kind === 'blocker' && !dueIds.has(note.id));
    const agents = agentsThatNeedYou(services.listAgents(context));
    const needsYouItems = [
      ...agents.map(({ title }) => title),
      ...services.listQuestions(context).map(({ askedBy }) => `${askedBy} asks you something`),
      ...[...followUpsDue, ...blockers].map(({ text }) => text),
    ];

    const { reviewsAwaiting, forgeSources } = readReviewsAwaiting(context);
    const timerHere = runningTimer?.workspaceId === workspace.id ? runningTimer : null;

    return {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workspaceColour: workspace.colour,
      damaged: false,
      counts: {
        needsYou: needsYouItems.length,
        blockers: openNotes.filter((note) => note.kind === 'blocker').length,
        followUpsDue: followUpsDue.length,
        reviewsAwaiting: reviewsAwaiting.length,
        timerRunning: timerHere !== null,
      },
      titles: {
        needsYou: needsYouItems,
        reviewsAwaiting: reviewsAwaiting.map(
          (review) => `${review.repository} #${review.number}: ${review.title}`,
        ),
        timerTicket: timerHere ? timerHere.ticketKey : null,
      },
      problem: forgeSources.find(({ problem }) => problem)?.problem ?? null,
    };
  });

  return { date: todayDate, workspaces: items };
}

const reasons: Partial<Record<AgentState, string>> = {
  needs_you: 'It asks you something',
  unclear: 'Look at its terminal',
  done: 'It finished, and you have not looked yet',
};

function agentsThatNeedYou(agents: readonly Agent[]) {
  return agents.flatMap(({ id, title, state, device }) => {
    const reason = reasons[state];
    return reason ? [{ id, title, state, why: `${reason}, on ${device}` }] : [];
  });
}

function readMyChangesActivity(workspace: WorkspaceContext): {
  myChangesActivity: TodayMyChangeItem[];
  allMyChangesCount: number;
} {
  const connections = workspace.connections
    .list()
    .filter((connection) => connection.service === 'github' || connection.service === 'gitlab');
  const connectionById = new Map(connections.map((connection) => [connection.id, connection]));
  const mineIds = new Set<string>();
  for (const list of workspace.changeLists.list()) {
    for (const id of list.mine ?? []) mineIds.add(id);
  }

  const items: TodayMyChangeItem[] = [];
  let allMyChangesCount = 0;

  for (const change of workspace.changes.list()) {
    if (!mineIds.has(change.id) && !change.listed.mine) continue;
    if (change.hidden) continue;
    const connection = connectionById.get(change.connectionId);
    if (!connection || (connection.service !== 'github' && connection.service !== 'gitlab')) {
      continue;
    }
    allMyChangesCount += 1;

    const { listed } = change;
    const storedDetail = workspace.details.find(change.id);
    const lookedAt = change.looked?.at ?? null;
    const reviewerComments: TodayMyChangeComment[] = [];
    let unreadCommentsCount = 0;

    for (const thread of storedDetail?.threads ?? []) {
      if (thread.resolved) continue;
      for (const comment of thread.comments) {
        if (comment.mine) continue;
        const cleanBody = cleanCommentPreview(comment.body);
        if (!cleanBody) continue;
        if (!lookedAt || comment.at > lookedAt) unreadCommentsCount += 1;
        reviewerComments.push({
          id: comment.id,
          author: comment.author,
          body: cleanBody,
          createdAt: comment.at,
          url: comment.url || null,
        });
      }
    }

    reviewerComments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const aiFindingsCount = workspace.remarks
      .listFor(change.id)
      .filter((remark) => remark.author === 'ai' && remark.decision !== 'dismissed').length;

    const changesRequested = listed.changesRequested.some((req) => !req.askedAgain);
    const conflicts = listed.conflicts === true;
    const attention: TodayMyChangeAttention[] = [];
    if (changesRequested) attention.push('changes_requested');
    if (unreadCommentsCount > 0 || reviewerComments.length > 0) attention.push('new_comments');
    if (conflicts) attention.push('conflicts');
    if (listed.checks === 'failed') attention.push('checks_failed');
    if (aiFindingsCount > 0) attention.push('ai_findings');
    if (attention.length === 0 && listed.checks === 'passed' && !listed.draft) {
      attention.push('ready');
    }

    items.push({
      id: change.id,
      repository: listed.repository,
      number: listed.number,
      title: listed.title,
      service: connection.service,
      url: listed.url,
      updatedAt: listed.updatedAt,
      checks: listed.checks,
      conflicts,
      changesRequested,
      commentsCount: reviewerComments.length,
      unreadCommentsCount,
      latestComments: reviewerComments.slice(0, 2),
      aiFindingsCount,
      attention,
    });
  }

  const priorityOf = (item: TodayMyChangeItem): number => {
    if (item.attention.includes('changes_requested')) return 0;
    if (item.unreadCommentsCount > 0) return 1;
    if (item.attention.includes('conflicts')) return 2;
    if (item.attention.includes('checks_failed')) return 3;
    if (item.attention.includes('new_comments')) return 4;
    if (item.attention.includes('ai_findings')) return 5;
    if (item.attention.includes('ready')) return 6;
    return 7;
  };

  items.sort((a, b) => {
    const diff = priorityOf(a) - priorityOf(b);
    return diff !== 0 ? diff : b.updatedAt.localeCompare(a.updatedAt);
  });

  return { myChangesActivity: items, allMyChangesCount };
}

function cleanCommentPreview(raw: string): string {
  const withoutHtmlComments = raw.replace(/<!--[\s\S]*?-->/g, ' ');
  const singleLine = withoutHtmlComments.replace(/\s+/g, ' ').trim();
  return singleLine.length > 180 ? `${singleLine.slice(0, 179).trimEnd()}…` : singleLine;
}

function readReviewsAwaiting(workspace: WorkspaceContext): {
  reviewsAwaiting: TodayReviewItem[];
  forgeSources: { connectionId: string; label: string; problem: string | null }[];
} {
  const connections = workspace.connections
    .list()
    .filter((connection) => connection.service === 'github' || connection.service === 'gitlab');
  const connectionById = new Map(connections.map((connection) => [connection.id, connection]));
  const listsById = new Map(workspace.changeLists.list().map((list) => [list.id, list]));

  const toReviewIds = new Set<string>();
  const forgeSources = connections.map((connection) => {
    const list = listsById.get(connection.id);
    for (const changeId of list?.toReview ?? []) toReviewIds.add(changeId);
    return {
      connectionId: connection.id,
      label: connection.label,
      problem: list?.problem?.message ?? null,
    };
  });

  const reviewsAwaiting: TodayReviewItem[] = [];
  for (const change of workspace.changes.list()) {
    if (!toReviewIds.has(change.id)) continue;
    if (change.hidden) continue;
    const connection = connectionById.get(change.connectionId);
    if (!connection || (connection.service !== 'github' && connection.service !== 'gitlab')) {
      continue;
    }
    const { listed } = change;
    const reviewedCommit = change.reviewedCommit ?? listed.reviewed?.commit ?? null;
    const reviewState: TodayReviewItem['reviewState'] =
      listed.request !== null
        ? reviewedCommit && reviewedCommit !== listed.headCommit
          ? 'updated'
          : 'new'
        : 'waiting';
    if (reviewState === 'waiting') continue;
    reviewsAwaiting.push({
      id: change.id,
      repository: listed.repository,
      number: listed.number,
      title: listed.title,
      author: listed.author,
      service: connection.service,
      updatedAt: listed.updatedAt,
      requestedAt: listed.request?.at ?? null,
      reviewState,
      checks: listed.checks,
    });
  }

  reviewsAwaiting.sort((a, b) =>
    (a.requestedAt ?? a.updatedAt).localeCompare(b.requestedAt ?? b.updatedAt),
  );

  return { reviewsAwaiting, forgeSources };
}
