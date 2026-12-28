import { serveStatic } from '@hono/bun';
import { Hono } from 'hono';

/** Serves the built web app. Any path that is not a file gets the page, which does its own routing. */
export function webApp(root: string): Hono {
  const app = new Hono();

  app.get(
    '/assets/*',
    serveStatic({
      root,
      // Vite puts a content hash in these names.
      onFound: (_path, c) => c.header('Cache-Control', 'public, max-age=31536000, immutable'),
    }),
    (c) => c.text('Not found', 404),
  );
  app.get(
    '*',
    async (c, next) => {
      c.header('Cache-Control', 'no-cache');
      await next();
    },
    serveStatic({ root }),
    serveStatic({ root, path: 'index.html' }),
    (c) => c.text('The web app has not been built. Run "bun run build".', 503),
  );

  return app;
}
