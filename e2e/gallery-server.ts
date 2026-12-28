import { fileURLToPath } from 'node:url';
import { createLogger } from '../apps/hub/src/logger';
import { serve } from '../apps/hub/src/serve';
import { webApp } from '../apps/hub/src/web-app';

// The gallery behind the real hub's headers, so its content policy applies to every component.
const logger = createLogger('info');
const webRoot = fileURLToPath(new URL('../packages/ui/dist', import.meta.url));
const server = serve({ host: '127.0.0.1', port: 0, logger, fetch: webApp(webRoot).fetch });
logger.info({ url: server.url.origin }, 'hub listening');
