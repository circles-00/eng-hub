import { internalError } from './internal-error';
import type { Logger } from './logger';

interface ServeOptions {
  host: string;
  port: number;
  logger: Logger;
  fetch: (request: Request) => Response | Promise<Response>;
}

export function serve({ host, port, logger, fetch }: ServeOptions): Bun.Server<undefined> {
  return Bun.serve({
    hostname: host,
    port,
    fetch,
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
