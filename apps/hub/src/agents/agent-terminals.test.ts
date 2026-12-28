import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  addMachineRoute,
  createWorkspaceRoute,
  listAgentsRoute,
  startAgentRoute,
  type TerminalOutput,
  terminalOutputSchema,
} from '@eng/contracts';
import { createFakeAgentRuntime, createFakeMachines, fakeFingerprint } from '@eng/testing';
import pino from 'pino';
import { createLiveSockets } from '../live/live-sockets';
import { serve } from '../serve';
import { stopServer } from '../stop-server';
import { createTestHub, readAs, type TestHub } from '../test-hub';

const logger = pino({ level: 'silent' });
const clock = { now: () => new Date() };

let hub: TestHub;
let fake: ReturnType<typeof createFakeAgentRuntime>;
let live: ReturnType<typeof createLiveSockets>;
let server: ReturnType<typeof serve>;
let session: string;
let sockets: WebSocket[];

beforeEach(async () => {
  fake = createFakeAgentRuntime();
  const { machines } = createFakeMachines(['laptop']);
  hub = await createTestHub({ machines, agentRuntime: fake.runtime });
  session = await hub.setUp();
  live = createLiveSockets({ sessions: hub.storage.login.sessions, clock });
  server = serve({ host: '127.0.0.1', port: 0, logger, live, fetch: hub.app.fetch });
  sockets = [];
});

afterEach(async () => {
  for (const socket of sockets) socket.close();
  live.close();
  await stopServer(server, 1_000);
  await hub.close();
});

async function startAgent(name: string) {
  const body = { name, colour: 'teal' };
  const created = await hub.request('POST', '/api/workspaces', { session, body });
  const { id } = await readAs(createWorkspaceRoute, created);
  const machine = {
    device: 'laptop',
    login: { user: 'sam', fingerprint: fakeFingerprint('laptop') },
  };
  const added = await hub.request('POST', `/api/w/${id}/machines`, { session, body: machine });
  const machineId = (await readAs(addMachineRoute, added)).id;
  hub.storage.contexts.open(id).projects.save({
    id: 'web',
    connectionId: 'github',
    service: 'github',
    repository: 'acme/web',
    url: 'https://github.com/acme/web',
    baseBranch: 'main',
    jiraKeys: [],
    checkouts: { [machineId]: '/home/sam/web' },
  });
  const started = await hub.request('POST', `/api/w/${id}/agents`, {
    session,
    body: {
      source: { kind: 'project', projectId: 'web' },
      projectId: 'web',
      machineId,
      worktree: false,
      permissions: 'manual',
      prompt: name,
    },
  });
  const agentId = (await readAs(startAgentRoute, started)).id;
  await until(() => fake.isRunning(agentId));
  return { id, agentId };
}

function open(id: string, agentId: string, { token = session, origin = server.url.origin } = {}) {
  const address = new URL(`/api/w/${id}/agents/${agentId}/terminal`, server.url);
  address.protocol = 'ws:';
  const socket = new WebSocket(address, {
    headers: { origin, cookie: `__Host-eng-session=${token}` },
  });
  sockets.push(socket);
  const outputs: TerminalOutput[] = [];
  const closed = Promise.withResolvers<number>();
  const opened = Promise.withResolvers<boolean>();
  socket.onopen = () => opened.resolve(true);
  socket.onmessage = ({ data }) => outputs.push(terminalOutputSchema.parse(JSON.parse(data)));
  socket.onclose = ({ code }) => {
    opened.resolve(false);
    closed.resolve(code);
  };
  const send = (message: unknown) => socket.send(JSON.stringify(message));
  const last = () => outputs.findLast((output) => output.type === 'screen');
  return { socket, send, outputs, last, opened: opened.promise, closed: closed.promise };
}

const size = (columns: number, rows = 24) => ({ type: 'size', columns, rows });

async function until(isTrue: () => boolean) {
  for (let tries = 0; tries < 300; tries += 1) {
    if (isTrue()) return;
    await Bun.sleep(10);
  }
  throw new Error('It did not happen within 3 s');
}

test('a page sees the terminal and types in it, but only through valid messages', async () => {
  const { id, agentId } = await startAgent('Work');
  const page = open(id, agentId);
  expect(await page.opened).toBe(true);
  page.send(size(80));
  await until(() => page.last()?.text.includes('> Work') ?? false);
  expect(page.outputs[0]).toMatchObject({ type: 'screen', full: true, columns: 80 });
  page.socket.send('not json');
  page.send({ type: 'keys', text: 'x'.repeat(5_000) });
  page.send({ type: 'size', columns: 9_999, rows: 1 });
  page.send({ type: 'keys', text: 'ok' });
  await until(() => fake.agent(agentId).typed !== '');
  expect(fake.agent(agentId).typed).toBe('ok');
  expect(page.last()).toMatchObject({ columns: 80 });
});

test('pages share one terminal, whose size follows whoever uses it', async () => {
  const { id, agentId } = await startAgent('Work');
  const laptop = open(id, agentId);
  await laptop.opened;
  laptop.send(size(160));
  await until(() => laptop.last()?.columns === 160);
  const phone = open(id, agentId);
  await phone.opened;
  phone.send(size(48));
  await until(() => phone.last()?.columns === 48 && laptop.last()?.columns === 48);
  laptop.send({ type: 'keys', text: 'a' });
  await until(() => phone.last()?.columns === 160);
  phone.send({ type: 'keys', text: 'b' });
  await until(() => laptop.last()?.columns === 48);
  phone.socket.close();
  await until(() => laptop.last()?.columns === 160);
  expect(fake.agent(agentId).typed).toBe('ab');
});

test('a machine that was away brings a whole screen back, and an agent that stopped says so', async () => {
  const { id, agentId } = await startAgent('Work');
  const page = open(id, agentId);
  await page.opened;
  page.send(size(80));
  await until(() => page.last() !== undefined);
  fake.setUnreachable('laptop', 'no_answer');
  await until(() => page.outputs.at(-1)?.type === 'waiting');
  fake.write(agentId, 'meanwhile');
  fake.setUnreachable('laptop');
  await until(() => page.outputs.at(-1)?.type === 'screen');
  expect(page.last()).toMatchObject({ full: true, text: expect.stringContaining('meanwhile') });
  fake.end(agentId);
  await until(() => page.outputs.at(-1)?.type === 'ended');
});

test('only the signed-in user on the hub itself reaches an agent, and only in its workspace', async () => {
  const work = await startAgent('Work');
  const side = await startAgent('Side');
  expect(await open(work.id, work.agentId).opened).toBe(true);
  expect(await open(side.id, work.agentId).opened).toBe(false);
  expect(await open(work.id, 'nope').opened).toBe(false);
  expect(await open(work.id, work.agentId, { token: 'made-up' }).opened).toBe(false);
  expect(await open(work.id, work.agentId, { origin: 'https://evil.example' }).opened).toBe(false);
  const listed = await hub.request('GET', `/api/w/${side.id}/agents`, { session });
  const { agents } = await readAs(listAgentsRoute, listed);
  expect(agents.map(({ id }) => id)).toEqual([side.agentId]);
});

test('signing out ends the terminal, and nothing typed after it arrives', async () => {
  const { id, agentId } = await startAgent('Work');
  const page = open(id, agentId);
  await page.opened;
  page.send(size(80));
  await until(() => page.last() !== undefined);
  await hub.request('POST', '/api/logout', { session });
  page.send({ type: 'keys', text: 'late' });
  expect(await page.closed).toBe(4401);
  expect(fake.agent(agentId).typed).toBe('');
});
