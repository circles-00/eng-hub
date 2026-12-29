import { afterAll, beforeAll, expect, test } from 'bun:test';
import { type NoticeEvent, noticeEventSchema, noticeSchema, noticesPath } from '@eng/contracts';
import {
  createFakeAgentRuntime,
  createFakeForge,
  createFakeMachines,
  createFakeNotifier,
  createForgeWorld,
  fakeFingerprint,
} from '@eng/testing';
import pino from 'pino';
import { createLiveSockets } from '../live/live-sockets';
import { serve } from '../serve';
import { stopServer } from '../stop-server';
import { createTestHub, type TestHub } from '../test-hub';

const { machines, device } = createFakeMachines(['laptop']);
device('laptop').repositories.push({
  path: '/home/sam/web',
  remote: 'git@forge.example:acme/web.git',
  branch: 'main',
});
const fakeAgents = createFakeAgentRuntime();
const fakeNotifier = createFakeNotifier();
let hub: TestHub;
let session: string;
let live: ReturnType<typeof createLiveSockets>;
let server: ReturnType<typeof serve>;

beforeAll(async () => {
  const world = createForgeWorld();
  hub = await createTestHub({
    machines,
    agentRuntime: fakeAgents.runtime,
    notifier: fakeNotifier.notifier,
    openForge: () => createFakeForge(world),
  });
  session = await hub.setUp();
  // The hub is restarted in between.
  const sessions = new Proxy(hub.storage.login.sessions, {
    get: (_, name) => Reflect.get(hub.storage.login.sessions, name),
  });
  live = createLiveSockets({ sessions, clock: { now: () => new Date() } });
  const logger = pino({ level: 'silent' });
  server = serve({
    host: '127.0.0.1',
    port: 0,
    logger,
    live,
    fetch: (...given) => hub.app.fetch(...given),
  });
});

afterAll(async () => {
  live.close();
  await stopServer(server, 1_000);
  await hub.close();
});

/** A page of the app. It is open once the hub knows what it shows. */
async function openPage(path: string | null, token = session) {
  const address = new URL(noticesPath, server.url);
  address.protocol = 'ws:';
  const headers = { origin: server.url.origin, cookie: `__Host-eng-session=${token}` };
  const socket = new WebSocket(address, { headers });
  const told: NoticeEvent[] = [];
  socket.onmessage = ({ data }) => told.push(noticeEventSchema.parse(JSON.parse(data)));
  const opened = await new Promise<boolean>((resolve) => {
    socket.onopen = () => resolve(true);
    socket.onclose = () => resolve(false);
  });
  if (opened) socket.send(JSON.stringify({ path }));
  await Bun.sleep(30);
  return { opened, told, close: () => socket.close() };
}

async function until(isTrue: () => boolean) {
  for (let tries = 0; tries < 200 && !isTrue(); tries += 1) await Bun.sleep(10);
  expect(isTrue()).toBe(true);
}

async function send(method: string, path: string, body?: unknown) {
  const response = await hub.request(method, path, { session, body });
  if (response.status !== 200) {
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  }
  return response.json();
}

test('agent needs_you notification includes questionId and answer:<key> approval actions', async () => {
  const workspace = (await send('POST', '/api/workspaces', {
    name: 'Work',
    colour: 'cobalt',
  })) as { id: string };
  const inside = `/api/w/${workspace.id}`;

  // Enable notifications for this workspace.
  await send('PUT', `${inside}/notifications/settings`, {
    enabled: true,
    quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: 'UTC' },
  });

  const connection = (await send('POST', `${inside}/connections`, {
    service: 'github',
    label: 'GitHub',
    token: 'ghp-test',
  })) as { id: string };
  const project = (await send('POST', `${inside}/projects`, {
    connectionId: connection.id,
    repository: 'acme/web',
  })) as { id: string };
  const machine = (await send('POST', `${inside}/machines`, {
    device: 'laptop',
    login: { user: 'sam', fingerprint: fakeFingerprint('laptop') },
  })) as { id: string };
  await send('PUT', `${inside}/projects/${project.id}/checkouts/${machine.id}`, {
    folder: '~/web',
  });

  const started = (await send('POST', `${inside}/agents`, {
    source: { kind: 'project', projectId: project.id },
    projectId: project.id,
    machineId: machine.id,
    worktree: false,
    tool: 'claude',
    model: null,
    permissions: 'manual',
    prompt: 'Run tests',
  })) as { id: string };

  while (!fakeAgents.isRunning(started.id)) await Bun.sleep(5);

  fakeAgents.set(
    started.id,
    { activity: 'asking' },
    {
      id: 'q-approve-1',
      kind: 'question',
      text: 'Allow running bun test?',
      options: [
        { key: '1', label: 'Yes', detail: null, isCurrent: true },
        { key: '2', label: 'No', detail: null, isCurrent: false },
        { key: '3', label: 'Always', detail: null, isCurrent: false },
      ],
      actions: [],
      leftOut: [],
    },
  );

  // Wait for async question lookup + notification dispatch.
  for (let i = 0; i < 40 && fakeNotifier.sent.length === 0; i += 1) {
    await Bun.sleep(10);
  }

  expect(fakeNotifier.sent).toHaveLength(1);
  expect(fakeNotifier.sent[0]).toMatchObject({
    workspaceId: workspace.id,
    kind: 'agent_needs_you',
    title: 'Run tests needs you',
    body: 'Allow running bun test?',
    url: `/w/${workspace.id}/agents/${started.id}`,
    agentId: started.id,
    questionId: 'q-approve-1',
  });
  // It would leave out one of the three.
  expect(fakeNotifier.sent[0]?.actions).toBeUndefined();

  // Open pages hear the same, whatever workspace they show, until it is answered.
  expect((await openPage('/', 'not-a-session')).opened).toBe(false);
  const page = await openPage(`/w/${workspace.id}/today`);
  const ask = async (id: string) => {
    const answered = `${inside}/agents/${started.id}/answer`;
    await send('POST', answered, { questionId: id, key: '1' });
  };
  const works = async () => {
    fakeAgents.set(started.id, { activity: 'working' });
    let state = '';
    while (state !== 'working') {
      await Bun.sleep(5);
      const { agents } = (await send('GET', `${inside}/agents`)) as { agents: { state: string }[] };
      state = agents[0]?.state ?? '';
    }
  };
  const tag = `agent-${started.id}`;
  const waiting = (...tags: string[]) => ({ type: 'waiting', tags });
  const notices = ({ told }: typeof page) =>
    told.flatMap((event) => (event.type === 'notice' ? [event] : []));

  // It hears of what waited before it was opened, with every answer.
  await until(() => page.told.length === 2);
  expect(page.told).toMatchObject([
    waiting(tag),
    { type: 'notice', isNews: false, notice: { tag, questionId: 'q-approve-1' } },
  ]);
  expect(notices(page)[0]?.notice.actions?.map(({ title }) => title)).toEqual([
    'Yes',
    'No',
    'Always',
  ]);
  await ask('q-approve-1');
  await works();
  await until(() => Bun.deepEquals(page.told.at(-1), waiting()));
  page.told.length = 0;
  const asking = (id: string) =>
    fakeAgents.set(
      started.id,
      { activity: 'asking' },
      {
        ...{ id, kind: 'question', text: 'Again?', actions: [], leftOut: [] },
        options: [{ key: '1', label: 'Yes', detail: null, isCurrent: true }],
      },
    );
  asking('q-2');
  await until(() => notices(page).length === 1);
  expect(notices(page)[0]).toEqual({
    type: 'notice',
    notice: noticeSchema.parse(fakeNotifier.sent.at(-1)),
    isNews: true,
  });
  await ask('q-2');
  await works();
  await until(() => Bun.deepEquals(page.told.at(-1), waiting()));

  // Neither the page nor the devices are told what somebody looks at.
  const looking = await openPage(`/w/${workspace.id}/agents/${started.id}`);
  const before = fakeNotifier.sent.length;
  page.told.length = 0;
  asking('q-3');
  await Bun.sleep(300);
  expect(fakeNotifier.sent).toHaveLength(before);
  expect([...notices(page), ...notices(looking)]).toEqual([]);
  looking.close();
  page.close();

  // What waits is known from the agents and the questions, so a restart loses nothing of it.
  const question = {
    ...{ id: crypto.randomUUID(), text: 'Keep the old API?', choices: [], agentId: started.id },
    ...{ askedBy: 'Run tests', askedAt: new Date().toISOString(), connectionId: 'c' },
    ...{ state: 'open' as const, answer: null },
  };
  await hub.restart(async () => {});
  hub.storage.contexts.open(workspace.id).userQuestions.save(question);
  const asked = `question-${question.id}`;
  const returned = await openPage(`/w/${workspace.id}/today`);
  await until(() => notices(returned).length === 2);
  expect(returned.told[0]).toEqual({ type: 'waiting', tags: [tag, asked] });
  expect(
    notices(returned)
      .map(({ notice }) => notice.tag)
      .sort(),
  ).toEqual([tag, asked]);
  expect(fakeNotifier.sent).toHaveLength(before);
  await send('POST', `${inside}/questions/${question.id}/answer`, { answer: 'Yes' });
  await until(() => Bun.deepEquals(returned.told.at(-1), waiting(tag)));

  // An archived workspace is quiet, also when a question or a review was left open in it.
  await send('POST', `${inside}/agents/${started.id}/stop`);
  const other = { ...question, id: crypto.randomUUID(), agentId: null };
  const { connection: terminal } = (await send('POST', `${inside}/mcp-connections`, {
    name: 'Laptop',
  })) as { connection: { id: string } };
  hub.storage.contexts
    .open(workspace.id)
    .userQuestions.save({ ...other, connectionId: terminal.id });
  const early = await openPage('/');
  await until(() => notices(early).length === 1);
  await send('PATCH', `/api/workspaces/${workspace.id}`, { archived: true });
  const late = await openPage('/');
  expect(late.told).toEqual([{ type: 'waiting', tags: [] }]);
  for (const each of [returned, early, late]) each.close();
});
