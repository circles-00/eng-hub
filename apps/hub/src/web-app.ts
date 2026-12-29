import { join } from 'node:path';
import { Hono } from 'hono';
import { serveStatic } from 'hono/serve-static';
import { securityHeaders } from './security-headers';

/** Serves the built web app. Any path that is not a file gets the page, which does its own routing. */
export function webApp(root: string): Hono {
  const app = new Hono();
  app.use(securityHeaders);

  app.get(
    '/assets/*',
    serveStatic({
      root,
      join,
      getContent: readFile,
      // Vite puts a content hash in these names.
      onFound: (_path, c) => c.header('Cache-Control', 'public, max-age=31536000, immutable'),
    }),
    (c) => c.text('Not found', 404),
  );
  app.get(
    '/manifest.webmanifest',
    serveStatic({
      root,
      join,
      getContent: readFile,
      onFound: (_path, c) => {
        c.header('Content-Type', 'application/manifest+json; charset=utf-8');
        c.header('Cache-Control', 'no-cache');
      },
    }),
    (c) => c.text('Not found', 404),
  );
  app.get(
    '/sw.js',
    serveStatic({
      root,
      join,
      getContent: readFile,
      onFound: (_path, c) => {
        c.header('Content-Type', 'application/javascript; charset=utf-8');
        c.header('Cache-Control', 'no-cache');
        c.header('Service-Worker-Allowed', '/');
      },
    }),
    (c) => c.text('Not found', 404),
  );
  app.get(
    '*',
    async (c, next) => {
      c.header('Cache-Control', 'no-cache');
      await next();
    },
    serveStatic({ root, join, getContent: readFile }),
    serveStatic({ root, join, getContent: readFile, path: 'index.html' }),
    (c) => c.text('The web app has not been built. Run "bun run build".', 503),
  );

  return app;
}

async function readFile(path: string): Promise<Blob | null> {
  try {
    const file = Bun.file(path);
    return (await file.exists()) ? file : null;
  } catch (error) {
    if (isImpossibleName(error)) return null;
    throw error;
  }
}

/** The address held a null byte or was too long, so no file can have that name. */
function isImpossibleName(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ERR_INVALID_ARG_VALUE' || error.code === 'ENAMETOOLONG')
  );
}
