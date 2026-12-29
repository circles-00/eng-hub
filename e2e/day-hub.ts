import { Database } from 'bun:sqlite';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../apps/hub/src/app';
import { readConfig } from '../apps/hub/src/config';
import { createLiveSockets } from '../apps/hub/src/live/live-sockets';
import { createLogger } from '../apps/hub/src/logger';
import { openStorage } from '../apps/hub/src/open-storage';
import { serve } from '../apps/hub/src/serve';
import { stopServer } from '../apps/hub/src/stop-server';
import { type Machines, newId, type ReviewTools } from '../packages/core/src/index';
import { openForge } from '../packages/forge/src/index';
import { createJira } from '../packages/jira/src/index';
import {
  addWorldTicket,
  createFakeAgentRuntime,
  createFakeReviewEngine,
  createJiraWorld,
  type JiraOutage,
  serveJira,
  type WorldJiraBoard,
  type WorldJiraStatus,
} from '../packages/testing/src/index';

// Real hub serving the built web app, wired to local HTTP fake Jira Cloud REST API v3 servers.

export const acmeSite = 'https://acme.atlassian.net';
export const sideSite = 'https://side.atlassian.net';
export const jiraEmail = 'sam@acme.com';
export const jiraToken = 'jira-e2e-secret-token';

export type DayCommand =
  | {
      do: 'addTicket';
      site: 'acme' | 'side';
      key: string;
      summary: string;
      status?: string;
      statusCategory?: 'todo' | 'in_progress' | 'done';
      /** In the current sprint unless told otherwise. */
      sprint?: 'active' | null;
      description?: string;
      comments?: {
        id: string;
        author: string;
        body: string;
        createdAt: string;
        updatedAt: string;
      }[];
    }
  | { do: 'setOutage'; site: 'acme' | 'side'; outage: JiraOutage | null }
  | {
      do: 'setWorkflow';
      site: 'acme' | 'side';
      projectKey: string;
      type: WorldJiraBoard['type'];
      /** One column each, in the order of the board. */
      statuses: WorldJiraStatus[];
    }
  | { do: 'delay'; site: 'acme' | 'side'; ms: number }
  | { do: 'delayBoards'; site: 'acme' | 'side'; ms: number }
  | { do: 'seedSentTime'; workspaceId: string; ticketKey: string }
  | { do: 'seedProject'; workspaceId: string; repository: string; jiraKeys: string[] }
  | {
      do: 'seedChange';
      workspaceId: string;
      repository: string;
      number: number;
      title: string;
      branch: string;
    };

const acmeWorld = createJiraWorld({ siteUrl: acmeSite });
const sideWorld = createJiraWorld({ siteUrl: sideSite });
const acmeJira = serveJira(acmeWorld, { email: jiraEmail, token: jiraToken });
const sideJira = serveJira(sideWorld, { email: jiraEmail, token: jiraToken });

const configResult = readConfig(process.env);
if (!configResult.ok) throw new Error('Invalid hub configuration');
const { host, port, publicOrigin, dataFolder, keyFile, logLevel } = configResult.config;

const logger = createLogger(logLevel);
const clock = { now: () => new Date() };
const setupCode = newId();
const storage = await openStorage({ dataFolder, keyFile, clock, logger });
const live = createLiveSockets({ sessions: storage.login.sessions, clock });

const noMachines: Machines = {
  setupScript: '',
  get directory(): never {
    throw new Error('Machines not used in day e2e');
  },
  get executor(): never {
    throw new Error('Machines not used in day e2e');
  },
  get survey(): never {
    throw new Error('Machines not used in day e2e');
  },
  get workingCopies(): never {
    throw new Error('Machines not used in day e2e');
  },
  get branches(): never {
    throw new Error('Machines not used in day e2e');
  },
};

const noReviewTools: ReviewTools = {
  find() {
    throw new Error('Review tools not used in day e2e');
  },
  models() {
    throw new Error('Review models not used in day e2e');
  },
};

const app = createApp({
  ...storage,
  machines: noMachines,
  agentRuntime: createFakeAgentRuntime().runtime,
  stopping: new AbortController().signal,
  reviewEngine: createFakeReviewEngine().engine,
  reviewTools: noReviewTools,
  isOnline: () => null,
  hubUser: 'sam',
  clock,
  logger,
  openForge,
  openIssueTracker({ address, email, token }) {
    const target = address === sideSite ? sideJira.url.origin : acmeJira.url.origin;
    return createJira({ address: target, siteUrl: address, email, token });
  },
  publicOrigin,
  setupCode,
  mcpAddresses: () => ({ here: `${server.url.origin}/mcp`, elsewhere: null }),
  webRoot: fileURLToPath(new URL('../apps/web/dist', import.meta.url)),
});

function worldOf(site: 'acme' | 'side') {
  return site === 'side' ? sideWorld : acmeWorld;
}

function handleCommand(command: DayCommand): unknown {
  switch (command.do) {
    case 'addTicket':
      addWorldTicket(worldOf(command.site), {
        key: command.key,
        summary: command.summary,
        sprint: command.sprint === undefined ? 'active' : command.sprint,
        ...(command.status ? { status: command.status } : {}),
        ...(command.statusCategory ? { statusCategory: command.statusCategory } : {}),
        ...(command.description !== undefined ? { description: command.description } : {}),
        ...(command.comments ? { comments: command.comments } : {}),
      });
      return { ok: true };
    case 'setOutage':
      worldOf(command.site).outage = command.outage ?? undefined;
      return { ok: true };
    case 'setWorkflow': {
      const { projectKey, type, statuses } = command;
      const world = worldOf(command.site);
      // Jira lists them in an order of its own.
      world.statuses.set(projectKey, statuses.toReversed());
      world.boards = world.boards.filter((board) => board.projectKey !== projectKey);
      world.boards.push({
        id: world.boards.length + 1,
        type,
        projectKey,
        columns: statuses.map(({ name }) => ({ name, statuses: [name] })),
        sprints: type === 'kanban' ? 'none' : 'some',
      });
      return { ok: true };
    }
    case 'delay':
      worldOf(command.site).delayMs = command.ms;
      return { ok: true };
    case 'delayBoards':
      worldOf(command.site).boardDelayMs = command.ms;
      return { ok: true };
    // As it was saved while time could still be sent to Jira.
    case 'seedSentTime': {
      const file = join(dataFolder, 'workspaces', command.workspaceId, 'workspace.sqlite');
      using db = new Database(file);
      const endedAt = new Date().toISOString();
      const entry = {
        id: 'sent-entry',
        ticketKey: command.ticketKey,
        ticketSummary: 'Sent long ago',
        startedAt: new Date(Date.parse(endedAt) - 60_000).toISOString(),
        endedAt,
        comment: '',
        site: null,
        worklog: { id: '1001', syncedAt: endedAt, fingerprint: '{}' },
        attempt: null,
      };
      db.run('INSERT INTO time_entries (id, item) VALUES (?, ?)', [
        entry.id,
        JSON.stringify(entry),
      ]);
      db.run('INSERT INTO audit_entries (at, action, subject) VALUES (?, ?, ?)', [
        endedAt,
        'worklog_sent',
        `${command.ticketKey}: 1m to acme.atlassian.net`,
      ]);
      return { ok: true };
    }
    case 'seedProject': {
      const file = join(dataFolder, 'workspaces', command.workspaceId, 'workspace.sqlite');
      using db = new Database(file);
      const item = {
        id: `proj-${command.repository}`,
        connectionId: 'seed-gh',
        service: 'github',
        repository: command.repository,
        url: `https://github.com/${command.repository}`,
        baseBranch: 'main',
        jiraKeys: command.jiraKeys,
        checkouts: {},
      };
      db.run('INSERT OR REPLACE INTO projects (id, item) VALUES (?, ?)', [
        item.id,
        JSON.stringify(item),
      ]);
      return { ok: true };
    }
    case 'seedChange': {
      const file = join(dataFolder, 'workspaces', command.workspaceId, 'workspace.sqlite');
      using db = new Database(file);
      db.run(
        'INSERT OR IGNORE INTO connections (id, service, label, address, email) VALUES (?, ?, ?, ?, ?)',
        ['seed-gh', 'github', 'GitHub', null, null],
      );
      const changeId = `chg-${command.number}`;
      const change = {
        id: changeId,
        connectionId: 'seed-gh',
        listed: {
          repository: command.repository,
          number: command.number,
          title: command.title,
          author: 'ana',
          url: `https://github.com/${command.repository}/pull/${command.number}`,
          createdAt: new Date(Date.now() - 3_600_000).toISOString(),
          updatedAt: new Date(Date.now() - 600_000).toISOString(),
          draft: false,
          sourceBranch: command.branch,
          targetBranch: 'main',
          headCommit: 'a'.repeat(40),
          size: { files: 3, additions: 42, deletions: 10 },
          checks: 'passed',
          mine: false,
          request: { at: new Date(Date.now() - 1_800_000).toISOString(), groups: [] },
          reviewed: null,
        },
        hidden: null,
        looked: null,
        reviewedCommit: null,
      };
      db.run('INSERT OR REPLACE INTO changes (id, item) VALUES (?, ?)', [
        changeId,
        JSON.stringify(change),
      ]);
      const lists = {
        id: 'seed-gh',
        completeAt: new Date().toISOString(),
        triedAt: new Date().toISOString(),
        problem: null,
        toReview: [changeId],
        mine: [],
        open: {},
      };
      db.run('INSERT OR REPLACE INTO change_lists (id, item) VALUES (?, ?)', [
        'seed-gh',
        JSON.stringify(lists),
      ]);
      return { changeId };
    }
  }
}

const control = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: async (request) => Response.json(handleCommand((await request.json()) as DayCommand)),
});
logger.info({ control: control.url.origin }, 'day control ready');

const server = serve({ host, port, logger, live, fetch: app.fetch });
logger.info({ url: server.url.origin }, 'hub listening');
if (storage.login.passwords.read() === undefined) {
  logger.warn({ setupCode }, 'open the hub in a browser and enter this setup code');
}

async function shutDown() {
  control.stop(true);
  acmeJira.stop(true);
  sideJira.stop(true);
  live.close();
  await stopServer(server, 3_000);
  storage.close();
  process.exit(0);
}

process.once('SIGINT', shutDown);
process.once('SIGTERM', shutDown);
