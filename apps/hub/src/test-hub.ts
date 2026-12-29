import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiErrorSchema, type RouteContract, type RouteResponse } from '@eng/contracts';
import type {
  AgentRuntime,
  CalendarFeeds,
  Clock,
  Machines,
  OpenForge,
  OpenIssueTracker,
  ReviewEngine,
  ReviewTools,
} from '@eng/core';
import pino from 'pino';
import { type AppOptions, createApp } from './app';
import { openStorage } from './open-storage';

export const testPassword = 'correct horse battery';
const setupCode = 'the-code';

interface RequestOptions {
  body?: unknown;
  /** A session token. */
  session?: string | undefined;
  origin?: string | undefined;
}

const noForge: OpenForge = () => {
  throw new Error('This test did not expect the hub to use GitHub or GitLab');
};

const noIssueTracker: OpenIssueTracker = () => {
  throw new Error('This test did not expect the hub to use Jira');
};

const noMachines: Machines = {
  setupScript: '',
  get directory(): never {
    throw new Error('This test did not expect the hub to look for machines');
  },
  get executor(): never {
    throw new Error('This test did not expect the hub to use a machine');
  },
  get survey(): never {
    throw new Error('This test did not expect the hub to look at a machine');
  },
  get workingCopies(): never {
    throw new Error('This test did not expect the hub to use Git on a machine');
  },
  get branches(): never {
    throw new Error('This test did not expect the hub to use Git on a machine');
  },
};

const noAgents = () => {
  throw new Error('This test did not expect the hub to run an agent');
};

const noAgentRuntime: AgentRuntime = {
  start: noAgents,
  stop: noAgents,
  prompt: noAgents,
  steer: noAgents,
  settings: noAgents,
  permit: noAgents,
  commands: noAgents,
  question: noAgents,
  answer: noAgents,
  watch: noAgents,
  openTerminal: noAgents,
  terminals: noAgents,
  arrange: noAgents,
  openShell: noAgents,
  runningIn: noAgents,
  closeShell: noAgents,
  interrupt: noAgents,
  attach: noAgents,
  readAttachment: noAgents,
  removeAttachments: noAgents,
  endEarlier: noAgents,
  follow: noAgents,
  readShellOutput: noAgents,
  stopShell: noAgents,
  readSubagent: noAgents,
};

const noReviewEngine: ReviewEngine = {
  review() {
    throw new Error('This test did not expect the hub to run an AI review');
  },
  followUp() {
    throw new Error('This test did not expect the hub to run a follow-up');
  },
  async cancel() {},
  async cleanUp() {},
};

const noReviewTools: ReviewTools = {
  find() {
    throw new Error('This test did not expect the hub to look for review tools');
  },
  models() {
    throw new Error('This test did not expect the hub to ask a tool for its models');
  },
};

const noCalendarFeeds: CalendarFeeds = {
  refusal: () => null,
  async read() {
    throw new Error('This test did not expect the hub to read a calendar');
  },
};

/** The whole hub on real files in a folder of its own, for tests. */
export async function createTestHub(
  options: Partial<
    Pick<
      AppOptions,
      | 'publicOrigin'
      | 'webRoot'
      | 'openForge'
      | 'openIssueTracker'
      | 'openRedmine'
      | 'machines'
      | 'agentRuntime'
      | 'reviewEngine'
      | 'reviewTools'
      | 'ticketReader'
      | 'live'
      | 'isOnline'
      | 'notifier'
      | 'calendarFeeds'
      | 'backupProblem'
    >
  > & {
    clock?: Clock;
  } = {},
) {
  const folder = await mkdtemp(join(tmpdir(), 'eng-hub-'));
  const logLines: string[] = [];
  const logger = pino({ level: 'debug' }, { write: (line) => logLines.push(line) });
  const clock = options.clock ?? { now: () => new Date() };
  const start = async () => {
    const stopping = new AbortController();
    const storage = await openStorage({
      dataFolder: join(folder, 'data'),
      keyFile: join(folder, 'hub.key'),
      clock,
      logger,
    });
    const app = createApp({
      ...storage,
      clock,
      logger,
      openForge: options.openForge ?? noForge,
      openIssueTracker: options.openIssueTracker ?? noIssueTracker,
      openRedmine: options.openRedmine,
      machines: options.machines ?? noMachines,
      agentRuntime: options.agentRuntime ?? noAgentRuntime,
      stopping: stopping.signal,
      reviewEngine: options.reviewEngine ?? noReviewEngine,
      reviewTools: options.reviewTools ?? noReviewTools,
      ticketReader: options.ticketReader,
      live: options.live,
      isOnline: options.isOnline ?? (() => null),
      notifier: options.notifier,
      calendarFeeds: options.calendarFeeds ?? noCalendarFeeds,
      backupProblem: options.backupProblem ?? (() => null),
      hubUser: 'sam',
      setupCode,
      publicOrigin: options.publicOrigin,
      mcpAddresses: () => ({ here: 'http://localhost/mcp', elsewhere: null }),
      webRoot: options.webRoot ?? join(folder, 'web'),
    });
    const stop = () => {
      stopping.abort();
      storage.close();
    };
    return { storage, app, stop };
  };
  let running = await start();

  /** Sends what a browser on the hub's own page would. */
  async function request(
    method: string,
    path: string,
    { body, session, origin = 'http://localhost' }: RequestOptions = {},
  ): Promise<Response> {
    const headers = new Headers({ host: 'localhost', origin });
    if (session) headers.set('cookie', `__Host-eng-session=${session}`);
    return running.app.request(path, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  return {
    get app() {
      return running.app;
    },
    get storage() {
      return running.storage;
    },
    folder,
    logLines,
    request,
    /** Sets the hub up and returns the session it starts. */
    async setUp(): Promise<string> {
      const body = { code: setupCode, password: testPassword };
      return sessionFrom(await request('POST', '/api/setup', { body }));
    },
    /** `whileStopped` can change the files the hub finds when it starts again. */
    async restart(whileStopped: () => Promise<unknown>) {
      running.stop();
      await whileStopped();
      running = await start();
    },
    async close() {
      running.stop();
      await rm(folder, { recursive: true });
    },
  };
}

export type TestHub = Awaited<ReturnType<typeof createTestHub>>;

export function sessionFrom(response: Response): string {
  const token = /__Host-eng-session=([^;]+)/.exec(response.headers.get('set-cookie') ?? '')?.[1];
  if (!token) throw new Error(`No session was started: ${response.status}`);
  return token;
}

/** The body, which must be what the contract says. */
export async function readAs<Route extends RouteContract>(
  route: Route,
  response: Response,
): Promise<RouteResponse<Route>> {
  // `parse` returns this type, but TypeScript can't work that out for a generic route.
  return route.response.parse(await response.json()) as RouteResponse<Route>;
}

export async function messageFrom(response: Response): Promise<string> {
  return apiErrorSchema.parse(await response.json()).error.message;
}
