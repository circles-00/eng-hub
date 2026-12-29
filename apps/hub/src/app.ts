import {
  type Agent,
  attachFileRoute,
  type Health,
  healthRoute,
  importWorkspaceRoute,
  largestAttachment,
} from '@eng/contracts';
import {
  type AgentRuntime,
  type CalendarFeeds,
  createAgents,
  createAgentWork,
  createAiReviewRunner,
  createBranchFixes,
  createReviewInbox,
  createTerminals,
  createTicketReader,
  createUserQuestions,
  currentLibrary,
  type MachineServices,
  type Machines,
  type NotificationStore,
  type Notifier,
  type OpenForge,
  type OpenIssueTracker,
  type OpenRedmine,
  openWorkspace,
  type Records,
  type ReviewEngine,
  type ReviewTools,
  type RunningTimerRepository,
  readFindings,
  refreshDueToolUsage,
  refused,
  type StoredItem,
  sharedLibrary,
  syncDueCalendars,
  type TicketReader,
  type WorkspaceContext,
  type WorkspaceContexts,
  type WorkspaceRepository,
} from '@eng/core';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createAgentConversations } from './agents/agent-conversations';
import { createShownTerminals } from './agents/shown-terminals';
import type { BackupProblem } from './backup-scheduler';
import { refuse, whyNotSaved } from './http/add-route';
import { checkOrigin } from './http/check-origin';
import type { HubEnv } from './http/hub-env';
import { requireSession } from './http/session-cookie';
import { internalError } from './internal-error';
import { addSocketRoutes } from './live/live-route';
import type { LiveSockets } from './live/live-sockets';
import { createLoginRoutes, type LoginOptions } from './login/routes';
import type { McpAddresses } from './mcp/addresses';
import { addMcpEndpoint } from './mcp/mcp-endpoint';
import { createNews } from './notifications/news';
import { securityHeaders } from './security-headers';
import { webApp } from './web-app';
import { agentRoutes } from './workspaces/agent-routes';
import { aiReviewRoutes } from './workspaces/ai-review-routes';
import { auditRoutes } from './workspaces/audit-routes';
import { calendarRoutes } from './workspaces/calendar-routes';
import { changeRoutes } from './workspaces/change-routes';
import { connectionRoutes } from './workspaces/connection-routes';
import { addHubDayRoutes, dayRoutes } from './workspaces/day-routes';
import { addSharedLibraryRoutes, libraryRoutes } from './workspaces/library-routes';
import { addWorkspaceListRoutes, exportRoutes } from './workspaces/list-routes';
import { machineRoutes } from './workspaces/machine-routes';
import { mcpRoutes } from './workspaces/mcp-routes';
import { addHubPushRoutes, notificationRoutes } from './workspaces/notification-routes';
import { projectLibraryRoutes } from './workspaces/project-library-routes';
import { projectRoutes } from './workspaces/project-routes';
import { questionRoutes } from './workspaces/question-routes';
import { redmineRoutes } from './workspaces/redmine-routes';
import { reviewRoutes } from './workspaces/review-routes';
import { reviewToolRoutes } from './workspaces/review-tool-routes';
import { terminalRoutes } from './workspaces/terminal-routes';
import { toolUsageRoutes } from './workspaces/tool-usage-routes';
import { enterWorkspace, workspacePath } from './workspaces/workspace-route';

const largestBody = 256 * 1024;
/** For a file, which is a third larger as text. */
const largestFileBody = Math.ceil(largestAttachment / 3) * 4 + 1_024;

export interface AppOptions extends LoginOptions {
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
  runningTimer: RunningTimerRepository;
  notifications: NotificationStore;
  notifier?: Notifier | undefined;
  openForge: OpenForge;
  openIssueTracker: OpenIssueTracker;
  openRedmine?: OpenRedmine | undefined;
  machines: Machines;
  agentRuntime: AgentRuntime;
  /** Ends what the hub keeps doing by itself. */
  stopping: AbortSignal;
  reviewEngine: ReviewEngine;
  reviewTools: ReviewTools;
  ticketReader?: TicketReader | undefined;
  live?: Pick<LiveSockets, 'send'> | undefined;
  isOnline: MachineServices['isOnline'];
  sharedItems: Records<StoredItem>;
  /** Who the hub runs as. */
  hubUser: string;
  webRoot: string;
  /** Known once the hub is listening. */
  mcpAddresses: () => McpAddresses;
  calendarFeeds: CalendarFeeds;
  backupProblem: () => BackupProblem;
}

export function createApp(options: AppOptions): Hono<HubEnv> {
  const { logger, publicOrigin, webRoot } = options;
  const app = new Hono<HubEnv>();

  app.use(async (c, next) => {
    const startedAt = performance.now();
    await next();
    // The path only: query strings can carry secrets.
    logger.debug(
      {
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        ms: Math.round(performance.now() - startedAt),
      },
      'request',
    );
  });
  app.use('/api/*', securityHeaders);
  app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  app.use('/api/*', checkOrigin(publicOrigin));
  const limitTo = (maxSize: number) =>
    bodyLimit({
      maxSize,
      onError: (c) => refuse(c, refused('invalid', 'This is too much data at once.').problem),
    });
  const filePath = new RegExp(`^${attachFileRoute.path.replaceAll(/:\w+/g, '[^/]+')}$`);
  const [limit, fileLimit] = [limitTo(largestBody), limitTo(largestFileBody)];
  app.use('/api/*', (c, next) =>
    (filePath.test(c.req.path) || c.req.path === importWorkspaceRoute.path ? fileLimit : limit)(
      c,
      next,
    ),
  );

  const loginRoutes = createLoginRoutes(options);
  app.get(healthRoute.path, (c) => c.json<Health>({ status: 'ok' }));
  loginRoutes.addOpen(app);

  // Everything registered from here on needs a session.
  app.use('/api/*', requireSession({ sessions: options.login.sessions, clock: options.clock }));
  loginRoutes.addSignedIn(app);
  addWorkspaceListRoutes(app, options);
  const shared = sharedLibrary(options.sharedItems);
  const libraryServices = {
    ...options,
    shared,
    currentLibrary: (workspace: WorkspaceContext, projectId: string | null) =>
      currentLibrary(workspace, shared, projectId),
  };
  const notifier: Notifier = options.notifier ?? {
    publicKey: null,
    async send() {},
  };
  const terminals = createTerminals({ runtime: options.agentRuntime });
  const publish: Pick<LiveSockets, 'send'>['send'] = (workspaceId, event) => {
    options.live?.send(workspaceId, event);
    if (event.type === 'agent_removed' || (event.type === 'agent' && hasEnded(event.agent))) {
      const opened = openWorkspace(options.contexts, workspaceId);
      if (opened.ok) questions.endOrphans(opened.value);
    }
    tellUser(workspaceId, event);
  };
  const questions = createUserQuestions({ clock: options.clock, publish });
  const onAgentError = (error: unknown) =>
    logger.error({ err: error }, 'an agent could not be followed');
  const agents = createAgents({
    ...libraryServices,
    runtime: options.agentRuntime,
    otherWorkspaces: (workspaceId) => othersThan(options, workspaceId),
    publish,
    onError: onAgentError,
    toolsAddress({ login }) {
      const { here, elsewhere } = options.mcpAddresses();
      return login === null ? here : elsewhere;
    },
  });
  const { openPages, tellUser } = createNews({ ...options, notifier, agents, questions });
  const services = {
    ...libraryServices,
    inbox: createReviewInbox(options),
    ...{ agents, listAgents: agents.list },
    ...{ questions, listQuestions: questions.list },
  };
  const aiReviews = createAiReviewRunner({
    engine: options.reviewEngine,
    library: libraryServices,
    openForge: options.openForge,
    ticketReader: options.ticketReader ?? createTicketReader(options.openIssueTracker),
    publish,
    onError: (error) => logger.error({ err: error }, 'ai review failed'),
  });
  for (const { id } of options.workspaces.list()) {
    // A damaged workspace is reported when the user opens it.
    const workspace = openWorkspace(options.contexts, id);
    if (!workspace.ok) continue;
    aiReviews.settle(workspace.value);
    agents.settle(workspace.value);
    questions.endOrphans(workspace.value);
  }
  const backgroundTimer = setInterval(() => {
    for (const ws of options.workspaces.list()) {
      if (ws.archived) continue;
      const opened = openWorkspace(options.contexts, ws.id);
      if (!opened.ok) continue;
      void syncDueCalendars(opened.value, options).catch((err) =>
        logger.warn({ err }, 'calendar sync failed'),
      );
      void services.inbox
        .refresh(opened.value, { isUrgent: false })
        .catch((err) => logger.warn({ err }, 'reading changes failed'));
      void refreshDueToolUsage(opened.value, options).catch((err) =>
        logger.warn({ err }, 'tool usage refresh failed'),
      );
    }
  }, 60_000);
  backgroundTimer.unref?.();
  options.stopping.addEventListener('abort', () => {
    clearInterval(backgroundTimer);
    agents.close();
  });
  addSharedLibraryRoutes(app, services);
  addHubDayRoutes(app, services);
  addHubPushRoutes(app, options);
  app.use(workspacePath, enterWorkspace(options));
  const openRedmine: OpenRedmine =
    options.openRedmine ??
    (() => {
      throw new Error('Redmine is not configured on this hub');
    });
  for (const add of [
    ...connectionRoutes(options.openForge, options.openIssueTracker, options.clock, openRedmine),
    ...auditRoutes,
    ...mcpRoutes(services),
    ...questionRoutes(questions),
    ...exportRoutes(options),
    ...notificationRoutes({ notifications: options.notifications, notifier }),
    ...projectRoutes(options),
    ...changeRoutes(services),
    ...machineRoutes(services),
    ...libraryRoutes(services),
    ...projectLibraryRoutes(services),
    ...reviewRoutes(options),
    ...aiReviewRoutes(aiReviews),
    ...reviewToolRoutes(options),
    ...toolUsageRoutes(options),
    ...calendarRoutes(options),
    ...dayRoutes(services),
    ...redmineRoutes({
      openRedmine,
      openIssueTracker: options.openIssueTracker,
      clock: options.clock,
    }),
    ...terminalRoutes(terminals),
    ...agentRoutes({
      ...services,
      work: createAgentWork(services),
      fixes: createBranchFixes(services),
    }),
  ]) {
    add(app);
  }
  addSocketRoutes(app, {
    agents,
    terminals,
    showTerminal: createShownTerminals(onAgentError),
    conversations: createAgentConversations(agents),
    openPages,
  });
  app.all('/api/*', (c) => refuse(c, refused('not_found', 'No such API route.').problem));

  addMcpEndpoint(app, {
    ...services,
    findingsChanged(workspace, changeId) {
      const read = readFindings(workspace, changeId);
      if (read.ok)
        publish(workspace.id, { type: 'remarks', changeId, remarks: read.value.findings });
    },
  });
  app.route('/', webApp(webRoot));

  app.onError((error, c) => {
    logger.error({ err: error, method: c.req.method, path: c.req.path }, 'request failed');
    const problem = whyNotSaved(error);
    if (problem) return refuse(c, problem);
    return c.json(internalError, 500);
  });

  return app;
}

const hasEnded = ({ state }: Agent) => state === 'stopped';

/** Null when one of them can't be read. */
function othersThan(
  { workspaces, contexts }: Pick<AppOptions, 'workspaces' | 'contexts'>,
  workspaceId: string,
): WorkspaceContext[] | null {
  const others: WorkspaceContext[] = [];
  for (const { id } of workspaces.list()) {
    if (id === workspaceId) continue;
    const opened = openWorkspace(contexts, id);
    if (!opened.ok) return null;
    others.push(opened.value);
  }
  return others;
}
