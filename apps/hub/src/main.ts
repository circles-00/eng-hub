import { fileURLToPath } from 'node:url';
import { newId } from '@eng/core';
import { openForge } from '@eng/forge';
import { createApp } from './app';
import { readConfig } from './config';
import { createLogger } from './logger';
import { openStorage } from './open-storage';
import { serve } from './serve';
import { stopServer } from './stop-server';

const shutdownGraceMs = 5_000;

// Whatever the hub writes is for this Linux user only.
process.umask(0o077);

const result = readConfig(process.env);
if (!result.ok) {
  createLogger('error').error({ problems: result.problems }, 'invalid configuration');
  process.exit(1);
}

const { host, port, publicOrigin, dataFolder, keyFile, logLevel } = result.config;
const logger = createLogger(logLevel);
const clock = { now: () => new Date() };
const setupCode = newId();

const storage = await openStorage({ dataFolder, keyFile, clock, logger }).catch((error) => {
  logger.error({ err: error }, 'could not open the data');
  process.exit(1);
});
const app = createApp({
  ...storage,
  clock,
  logger,
  openForge,
  publicOrigin,
  setupCode,
  webRoot: fileURLToPath(new URL('../../web/dist', import.meta.url)),
});

const server = listen();
process.once('SIGINT', shutDown);
process.once('SIGTERM', shutDown);
logger.info({ url: server.url.origin }, 'hub listening');
if (storage.login.passwords.read() === undefined) {
  logger.warn({ setupCode }, 'open the hub in a browser and enter this setup code');
}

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
  storage.close();
  logger.info('hub stopped');
  process.exit(0);
}
