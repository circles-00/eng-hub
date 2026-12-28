import { type Health, healthRoute } from '@eng/contracts';
import {
  createAiReviewRunner,
  createTicketReader,
  currentLibrary,
  type MachineServices,
  type Machines,
  type OpenForge,
  type OpenIssueTracker,
  type Records,
  type ReviewEngine,
  type ReviewTools,
  type RunningTimerRepository,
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
import { refuse } from './http/add-route';
import { checkOrigin } from './http/check-origin';
import type { HubEnv } from './http/hub-env';
import { requireSession } from './http/session-cookie';
import { internalError } from './internal-error';
import { addLiveRoute } from './live/live-route';
import type { LiveSockets } from './live/live-sockets';
import { createLoginRoutes, type LoginOptions } from './login/routes';
import { securityHeaders } from './security-headers';
import { webApp } from './web-app';
import { aiReviewRoutes } from './workspaces/ai-review-routes';
import { auditRoutes } from './workspaces/audit-routes';
import { changeRoutes } from './workspaces/change-routes';
import { connectionRoutes } from './workspaces/connection-routes';
import { addHubDayRoutes, dayRoutes } from './workspaces/day-routes';
import { addSharedLibraryRoutes, libraryRoutes } from './workspaces/library-routes';
import { addWorkspaceListRoutes } from './workspaces/list-routes';
import { machineRoutes } from './workspaces/machine-routes';
import { projectRoutes } from './workspaces/project-routes';
import { reviewRoutes } from './workspaces/review-routes';
import { reviewToolRoutes } from './workspaces/review-tool-routes';
import { enterWorkspace, workspacePath } from './workspaces/workspace-route';

const largestBody = 256 * 1024;

export interface AppOptions extends LoginOptions {
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
  runningTimer: RunningTimerRepository;
  openForge: OpenForge;
  openIssueTracker: OpenIssueTracker;
  machines: Machines;
  reviewEngine: ReviewEngine;
  reviewTools: ReviewTools;
  ticketReader?: TicketReader | undefined;
  live?: Pick<LiveSockets, 'send'> | undefined;
  isOnline: MachineServices['isOnline'];
  sharedItems: Records<StoredItem>;
  /** Who the hub runs as. */
  hubUser: string;
  webRoot: string;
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
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: largestBody,
      onError: (c) => refuse(c, refused('invalid', 'This is too much data at once.').problem),
    }),
  );

  const loginRoutes = createLoginRoutes(options);
  app.get(healthRoute.path, (c) => c.json<Health>({ status: 'ok' }));
  loginRoutes.addOpen(app);

  // Everything registered from here on needs a session.
  app.use('/api/*', requireSession({ sessions: options.login.sessions, clock: options.clock }));
  loginRoutes.addSignedIn(app);
  addWorkspaceListRoutes(app, options);
  const shared = sharedLibrary(options.sharedItems);
  const services = {
    ...options,
    shared,
    currentLibrary: (workspace: WorkspaceContext) => currentLibrary(workspace, shared),
  };
  const aiReviews = createAiReviewRunner({
    engine: options.reviewEngine,
    library: services,
    openForge: options.openForge,
    ticketReader: options.ticketReader ?? createTicketReader(options.openIssueTracker),
    publish: (workspaceId, event) => options.live?.send(workspaceId, event),
    onError: (error) => logger.error({ err: error }, 'ai review failed'),
  });
  for (const { id } of options.workspaces.list()) {
    try {
      aiReviews.settle(options.contexts.open(id));
    } catch {
      // A damaged workspace is reported when the user opens it.
    }
  }
  addSharedLibraryRoutes(app, services);
  addHubDayRoutes(app, services);
  app.use(workspacePath, enterWorkspace(options));
  for (const add of [
    ...connectionRoutes(options.openForge, options.openIssueTracker, options.clock),
    ...auditRoutes,
    ...projectRoutes(options),
    ...changeRoutes(options),
    ...machineRoutes(services),
    ...libraryRoutes(services),
    ...reviewRoutes(options),
    ...aiReviewRoutes(aiReviews),
    ...reviewToolRoutes(options),
    ...dayRoutes(services),
  ]) {
    add(app);
  }
  addLiveRoute(app);
  app.all('/api/*', (c) => refuse(c, refused('not_found', 'No such API route.').problem));

  app.route('/', webApp(webRoot));

  app.onError((error, c) => {
    logger.error({ err: error, method: c.req.method, path: c.req.path }, 'request failed');
    return c.json(internalError, 500);
  });

  return app;
}
