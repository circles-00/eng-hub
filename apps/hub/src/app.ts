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
  createAgents,
  createAgentWork,
  createAiReviewRunner,
  createConflictFixes,
  createNotificationDispatcher,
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
  openWorkspace,
  type Records,
  type ReviewEngine,
  type ReviewTools,
  type RunningTimerRepository,
  readFindings,
  refused,
  type StoredItem,
  sharedLibrary,
  type TicketReader,
  type WorkspaceContext,
  type WorkspaceContexts,
  type WorkspaceRepository,
} from '@eng/core';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createAgentConversations } from './agents/agent-conversations';
import { createShownTerminals } from './agents/shown-terminals';
import { refuse } from './http/add-route';
import { checkOrigin } from './http/check-origin';
import type { HubEnv } from './http/hub-env';
import { requireSession } from './http/session-cookie';
import { internalError } from './internal-error';
import { addSocketRoutes } from './live/live-route';
import type { LiveSockets } from './live/live-sockets';
import { createLoginRoutes, type LoginOptions } from './login/routes';
import type { McpAddresses } from './mcp/addresses';
import { addMcpEndpoint } from './mcp/mcp-endpoint';
import { createOpenPages } from './notifications/open-pages';
import { securityHeaders } from './security-headers';
import { webApp } from './web-app';
import { agentRoutes } from './workspaces/agent-routes';
import { aiReviewRoutes } from './workspaces/ai-review-routes';
import { auditRoutes } from './workspaces/audit-routes';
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
import { reviewRoutes } from './workspaces/review-routes';
import { reviewToolRoutes } from './workspaces/review-tool-routes';
import { terminalRoutes } from './workspaces/terminal-routes';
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
  const openPages = createOpenPages();
  const notificationDispatcher = createNotificationDispatcher({
    store: options.notifications,
    notifier,
    pages: openPages,
    clock: options.clock,
    onError: (error) => logger.warn({ err: error }, 'notification failed'),
  });
  const publish: Pick<LiveSockets, 'send'>['send'] = (workspaceId, event) => {
    if (event.type === 'agent_removed') openPages.settle(`agent-${event.agentId}`);
    if (event.type === 'agent' && event.agent.state !== 'needs_you') {
      openPages.settle(`agent-${event.agent.id}`);
    }
    options.live?.send(workspaceId, event);
    if (event.type === 'agent_removed' || (event.type === 'agent' && hasEnded(event.agent))) {
      const opened = openWorkspace(options.contexts, workspaceId);
      if (opened.ok) questions.endOrphans(opened.value);
    }
    if (event.type === 'agent' && event.news === 'needs_you') {
      void (async () => {
        let questionId: string | undefined;
        let actions: { action: string; title: string }[] | undefined;
        let body = event.agent.doing ?? 'Waiting for your approval or input.';
        const opened = openWorkspace(options.contexts, workspaceId);
        if (opened.ok) {
          const asked = await agents.question(opened.value, event.agent.id);
          if (asked.ok && asked.value) {
            questionId = asked.value.id;
            body = asked.value.text || body;
            // Browsers display at most 2 action buttons reliably on a notification.
            const choices = asked.value.options.slice(0, 2);
            if (choices.length > 0) {
              actions = choices.map(({ key, label }) => ({
                action: `answer:${key}`,
                title: label,
              }));
            }
          }
        }
        await notificationDispatcher.dispatch({
          workspaceId,
          kind: 'agent_needs_you',
          title: `${event.agent.title} needs you`,
          body,
          url: `/w/${workspaceId}/agents/${event.agent.id}`,
          tag: `agent-${event.agent.id}`,
          agentId: event.agent.id,
          questionId,
          actions,
        });
      })();
    } else if (event.type === 'agent' && event.news === 'finished') {
      const failed = event.agent.problem !== null;
      void notificationDispatcher.dispatch({
        workspaceId,
        kind: failed ? 'agent_failed' : 'agent_finished',
        title: failed ? `${event.agent.title} failed` : `${event.agent.title} finished`,
        body: event.agent.problem ?? 'Agent finished its turn.',
        url: `/w/${workspaceId}/agents/${event.agent.id}`,
        tag: `agent-${event.agent.id}`,
        agentId: event.agent.id,
      });
    } else if (
      event.type === 'ai_review' &&
      (event.review.state === 'finished' || event.review.state === 'failed')
    ) {
      const failed = event.review.state === 'failed';
      void notificationDispatcher.dispatch({
        workspaceId,
        kind: 'review_finished',
        title: failed ? 'AI review failed' : 'AI review finished',
        body: failed
          ? (event.review.problem ?? 'The review did not complete.')
          : (event.review.summary ?? 'Review results are ready.'),
        url: `/w/${workspaceId}/reviews/${event.changeId}`,
        tag: `review-${event.changeId}`,
      });
    } else if (event.type === 'user_questions' && event.asked) {
      const { id, askedBy, agentId, text } = event.asked;
      void notificationDispatcher.dispatch({
        workspaceId,
        kind: 'agent_needs_you',
        title: `${askedBy} asks you something`,
        body: text,
        url: `/w/${workspaceId}/agents${agentId ? `/${agentId}` : ''}`,
        tag: `question-${id}`,
        agentId: agentId ?? undefined,
      });
    }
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
  const services = {
    ...libraryServices,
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
  options.stopping.addEventListener('abort', agents.close);
  addSharedLibraryRoutes(app, services);
  addHubDayRoutes(app, services);
  addHubPushRoutes(app, options);
  app.use(workspacePath, enterWorkspace(options));
  for (const add of [
    ...connectionRoutes(options.openForge, options.openIssueTracker, options.clock),
    ...auditRoutes,
    ...mcpRoutes(services),
    ...questionRoutes(questions),
    ...exportRoutes(options),
    ...notificationRoutes({ notifications: options.notifications, notifier }),
    ...projectRoutes(options),
    ...changeRoutes(options),
    ...machineRoutes(services),
    ...libraryRoutes(services),
    ...projectLibraryRoutes(services),
    ...reviewRoutes(options),
    ...aiReviewRoutes(aiReviews),
    ...reviewToolRoutes(options),
    ...dayRoutes(services),
    ...terminalRoutes(terminals),
    ...agentRoutes({
      ...services,
      work: createAgentWork(services),
      conflicts: createConflictFixes(services),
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
