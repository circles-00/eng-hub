import { fileURLToPath } from 'node:url';
import { createApp } from './app';
import { readConfig } from './config';
import { createLogger } from './logger';
import { serve } from './serve';
import { stopServer } from './stop-server';

const shutdownGraceMs = 5_000;

const result = readConfig(process.env);
if (!result.ok) {
  createLogger('error').error({ problems: result.problems }, 'invalid configuration');
  process.exit(1);
}

const { host, port, logLevel } = result.config;
const logger = createLogger(logLevel);
const app = createApp({
  logger,
  webRoot: fileURLToPath(new URL('../../web/dist', import.meta.url)),
});

const server = listen();
logger.info({ url: server.url.origin }, 'hub listening');

process.once('SIGINT', shutDown);
process.once('SIGTERM', shutDown);

function listen() {
  try {
    return serve({ host, port, logger, fetch: app.fetch });
  } catch (error) {
    logger.error({ err: error, host, port }, 'could not listen');
    process.exit(1);
  }
}

async function shutDown(signal: NodeJS.Signals) {
  logger.info({ signal }, 'hub stopping');
  if (!(await stopServer(server, shutdownGraceMs))) {
    logger.warn('some requests did not finish in time');
  }
  logger.info('hub stopped');
  process.exit(0);
}
