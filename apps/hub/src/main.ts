import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentProgram, createAgentRuntime } from '@eng/agent-runtime';
import { createCalendarFeeds } from '@eng/calendar';
import { newId } from '@eng/core';
import { DataInUse } from '@eng/db';
import { openForge } from '@eng/forge';
import { openIssueTracker } from '@eng/jira';
import { openMachines } from '@eng/machines';
import { createRedmineClient } from '@eng/redmine';
import { createReviewEngine, createReviewTools } from '@eng/review-tools';
import { createApp } from './app';
import { startBackupScheduler } from './backup-scheduler';
import { readConfig } from './config';
import { createLiveSockets } from './live/live-sockets';
import { watchMachines } from './live/machine-presence';
import { createLogger } from './logger';
import { mcpAddresses } from './mcp/addresses';
import { createWebPushNotifier } from './notifications/web-push-notifier';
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

const {
  host,
  port,
  publicOrigin,
  tls,
  dataFolder,
  keyFile,
  tailscale,
  localNetworks,
  sshPort,
  inContainer,
  logLevel,
} = result.config;
const logger = createLogger(logLevel);
const clock = { now: () => new Date() };
const setupCode = newId();

const storage = await openStorage({ dataFolder, keyFile, clock, logger }).catch((error) => {
  if (error instanceof DataInUse) logger.error(error.message);
  else logger.error({ err: error }, 'could not open the data');
  process.exit(1);
});
const machines = await openMachines({
  keyFile: join(dirname(keyFile), 'machines.key'),
  folder: join(dataFolder, 'machines'),
  home: homedir(),
  tailscale,
  localNetworks,
  nameLookup: 'avahi-resolve',
  sshPort,
  isOnHost: !inContainer,
  agents: agentProgram,
}).catch((error) => {
  logger.error({ err: error }, 'could not prepare the connection to machines');
  process.exit(1);
});
const live = createLiveSockets({ sessions: storage.login.sessions, clock });
const presence = watchMachines({ machines, contexts: storage.contexts, live, logger });
const backups = startBackupScheduler({ dataFolder, clock, logger });
const notifier = await createWebPushNotifier({
  store: storage.notifications,
  subject: publicOrigin ?? 'mailto:hub@eng-system.local',
  logger,
});
const stopping = new AbortController();
const app = createApp({
  ...storage,
  notifier,
  machines,
  reviewEngine: createReviewEngine(machines.executor),
  reviewTools: createReviewTools(machines.executor),
  agentRuntime: createAgentRuntime(machines.executor),
  live,
  stopping: stopping.signal,
  isOnline: presence.isOnline,
  hubUser: userInfo().username,
  clock,
  logger,
  openForge,
  openIssueTracker,
  openRedmine: createRedmineClient(),
  calendarFeeds: createCalendarFeeds(),
  backupProblem: backups.problem,
  publicOrigin,
  setupCode,
  mcpAddresses: () => mcpAddresses(result.config, server.url.origin),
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
    return serve({ host, port, tls, logger, live, fetch: app.fetch });
  } catch (error) {
    logger.error({ err: error, host, port }, 'could not listen');
    process.exit(1);
  }
}

async function shutDown(signal: NodeJS.Signals) {
  logger.info({ signal }, 'hub stopping');
  stopping.abort();
  backups.stop();
  presence.stop();
  live.close();
  if (!(await stopServer(server, shutdownGraceMs))) {
    logger.warn('some requests did not finish in time');
  }
  machines.close();
  storage.close();
  logger.info('hub stopped');
  process.exit(0);
}
