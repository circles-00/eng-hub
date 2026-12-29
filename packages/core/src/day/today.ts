import type {
  Agent,
  AgentState,
  AllWorkspacesTodayItem,
  AllWorkspacesTodayResponse,
  TodayResponse,
  TodayReviewItem,
  UserQuestion,
} from '@eng/contracts';
import { type WorkspaceContext, WorkspaceDamaged } from '../ports/workspace-context';
import { listDayNotes } from './notes';
import { localDateString, normalizeTimeZone } from './time-math';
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

  const { reviewsAwaiting, forgeSources } = readReviewsAwaiting(workspace);

  return {
    date: todayDate,
    needsYou: {
      agents: agentsThatNeedYou(services, workspace),
      questions: services.listQuestions(workspace),
      followUpsDue,
      blockers,
    },
    runningTimer,
    reviewsAwaiting,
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
    const agents = agentsThatNeedYou(services, context);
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

function agentsThatNeedYou({ listAgents }: TodayServices, workspace: WorkspaceContext) {
  return listAgents(workspace).flatMap(({ id, title, state, device }) => {
    const reason = reasons[state];
    return reason ? [{ id, title, state, why: `${reason}, on ${device}` }] : [];
  });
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
