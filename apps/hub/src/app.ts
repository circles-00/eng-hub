import { type ApiError, type Health, healthRoute } from '@eng/contracts';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { Logger } from './logger';
import { webApp } from './web-app';

export function createApp({ logger, webRoot }: { logger: Logger; webRoot: string }): Hono {
  const app = new Hono();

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

  app.get(healthRoute.path, (c) => c.json<Health>({ status: 'ok' }));
  app.all('/api/*', (c) =>
    c.json<ApiError>({ error: { code: 'not_found', message: 'No such API route.' } }, 404),
  );
  app.route('/', webApp(webRoot));

  app.onError((error, c) => {
    logger.error({ err: error, method: c.req.method, path: c.req.path }, 'request failed');
    return c.json<ApiError>(
      { error: { code: 'internal', message: 'The hub failed to handle this request.' } },
      500,
    );
  });

  return app;
}
