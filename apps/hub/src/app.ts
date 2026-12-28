import { type Health, healthRoute } from '@eng/contracts';
import {
  type OpenForge,
  refused,
  type WorkspaceContexts,
  type WorkspaceRepository,
} from '@eng/core';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { refuse } from './http/add-route';
import { checkOrigin } from './http/check-origin';
import type { HubEnv } from './http/hub-env';
import { requireSession } from './http/session-cookie';
import { internalError } from './internal-error';
import { createLoginRoutes, type LoginOptions } from './login/routes';
import { webApp } from './web-app';
import { auditRoutes } from './workspaces/audit-routes';
import { changeRoutes } from './workspaces/change-routes';
import { connectionRoutes } from './workspaces/connection-routes';
import { addWorkspaceListRoutes } from './workspaces/list-routes';
import { projectRoutes } from './workspaces/project-routes';
import { reviewRoutes } from './workspaces/review-routes';
import { openWorkspace, workspacePath } from './workspaces/workspace-route';

const largestBody = 256 * 1024;

export interface AppOptions extends LoginOptions {
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
  openForge: OpenForge;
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
  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
      },
    }),
  );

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

  const login = createLoginRoutes(options);
  app.get(healthRoute.path, (c) => c.json<Health>({ status: 'ok' }));
  login.addOpen(app);

  // Everything registered from here on needs a session.
  app.use('/api/*', requireSession(options));
  login.addSignedIn(app);
  addWorkspaceListRoutes(app, options);
  app.use(workspacePath, openWorkspace(options));
  for (const add of [
    ...connectionRoutes(options.openForge),
    ...auditRoutes,
    ...projectRoutes(options.openForge),
    ...changeRoutes(options),
    ...reviewRoutes(options),
  ]) {
    add(app);
  }
  app.all('/api/*', (c) => refuse(c, refused('not_found', 'No such API route.').problem));

  app.route('/', webApp(webRoot));

  app.onError((error, c) => {
    logger.error({ err: error, method: c.req.method, path: c.req.path }, 'request failed');
    return c.json(internalError, 500);
  });

  return app;
}
