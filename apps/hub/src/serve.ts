import type { TlsConfig } from './config';
import type { HubEnv } from './http/hub-env';
import { internalError } from './internal-error';
import type { LiveSocket, LiveSockets } from './live/live-sockets';
import type { Logger } from './logger';

interface ServeOptions {
  host: string;
  port: number;
  tls?: TlsConfig | undefined;
  logger: Logger;
  /** Without it, no request can become a socket. */
  live?: LiveSockets;
  fetch: (request: Request, bindings: HubEnv['Bindings']) => Response | Promise<Response>;
}

export function serve({
  host,
  port,
  tls,
  logger,
  live,
  fetch,
}: ServeOptions): Bun.Server<LiveSocket> {
  return Bun.serve({
    hostname: host,
    port,
    ...(tls && { tls: { cert: Bun.file(tls.cert), key: Bun.file(tls.key) } }),
    async fetch(request, server) {
      if (request.method !== 'HEAD') return fetch(request, { server });
      // Bun would say that there is nothing. The length is that of the answer to a GET.
      const response = await fetch(new Request(request, { method: 'GET' }), { server });
      const headers = new Headers(response.headers);
      headers.set('Content-Length', String((await response.blob()).size));
      return new Response(null, { status: response.status, headers });
    },
    websocket: live?.handler ?? { data: {} as LiveSocket, message() {} },
    // Posting a review waits for GitHub or GitLab, and the default of 10 seconds is too short for it.
    idleTimeout: 240,
    // Otherwise Bun may answer a failure with a page that shows source code and paths.
    development: false,
    // Turning that off makes Bun share a port that another hub is already using.
    reusePort: false,
    // Reached when a response fails after the app returned it, such as a file that can't be read.
    error(error) {
      logger.error({ err: error }, 'response failed');
      return Response.json(internalError, { status: 500 });
    },
  });
}
