import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  addMachineRoute,
  attachFileRoute,
  type ConversationItem,
  type ConversationOutput,
  conversationOutputSchema,
  createWorkspaceRoute,
  largestAttachment,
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
      tool: 'claude',
      model: null,
      permissions: 'manual',
      prompt: name,
    },
  });
  const agentId = (await readAs(startAgentRoute, started)).id;
  await until(() => fake.isRunning(agentId));
  return { id, agentId, machineId };
}

const open = (id: string, agentId: string, options = {}) =>
  openAt(`/api/w/${id}/agents/${agentId}/terminal`, options);

function openAt(path: string, { token = session, origin = server.url.origin } = {}) {
  const address = new URL(path, server.url);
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

test('a shell is shown and typed in until it is closed, and only in its own workspace', async () => {
  const [work, side] = [await startAgent('Work'), await startAgent('Side')];
  const shellId = crypto.randomUUID();
  const terminals = `/api/w/${work.id}/machines/${work.machineId}/terminals`;
  const send = (path: string, body: unknown) => hub.request('POST', path, { session, body });
  const opening = { do: 'open', id: shellId, from: work.agentId, place: 'right' };
  expect((await send(terminals, opening)).status).toBe(200);
  const shellIn = ({ id, machineId }: typeof work, shell: string = shellId) =>
    openAt(`/api/w/${id}/machines/${machineId}/shells/${shell}/terminal`);

  const page = shellIn(work);
  await page.opened;
  page.send(size(80));
  await until(() => page.last()?.columns === 80);
  page.send({ type: 'keys', text: 'ls' });
  await until(() => fake.shells.get(shellId)?.typed === 'ls');

  // Neither the shell of another workspace nor an agent is a shell of this one.
  for (const other of [shellIn(side), shellIn(work, work.agentId)]) {
    await other.opened;
    other.send(size(80));
    await until(() => other.outputs.length > 0);
    expect(other.outputs).toEqual([{ type: 'ended' }]);
  }
  expect(await shellIn({ ...side, machineId: work.machineId }).opened).toBe(false);

  await send(`${terminals}/close`, { what: 'terminal', id: shellId, accepted: [] });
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

/** What a page has of a conversation, put together as the page does it. */
async function openConversation(id: string, agentId: string, from = '') {
  const address = new URL(`/api/w/${id}/agents/${agentId}/conversation`, server.url);
  address.protocol = 'ws:';
  address.searchParams.set('from', from);
  const socket = new WebSocket(address, {
    headers: { origin: server.url.origin, cookie: `__Host-eng-session=${session}` },
  });
  sockets.push(socket);
  const outputs: ConversationOutput[] = [];
  let start = 0;
  let items: ConversationItem[] = [];
  socket.onmessage = ({ data }) => {
    const output = conversationOutputSchema.parse(JSON.parse(data));
    outputs.push(output);
    if (output.type !== 'items') return;
    if (output.replaces === 'older') items = [...output.items, ...items];
    else if (output.replaces === 'all') items = output.items;
    else items = [...items.slice(0, output.start - start), ...output.items];
    if (output.replaces !== 'end') start = output.start;
  };
  await new Promise((resolve) => {
    socket.onopen = resolve;
  });
  const askOlder = () => socket.send(JSON.stringify({ type: 'older' }));
  return { outputs, askOlder, ids: () => items.map((item) => item.id), start: () => start };
}

const answer = (at: number, text = `Answer ${at}`) =>
  ({ id: `a${at}`, kind: 'answer', text }) as const;

test('a long conversation comes in parts, and then only what is new', async () => {
  const { id, agentId } = await startAgent('Work');
  fake.say(agentId, ...Array.from({ length: 150 }, (_, at) => answer(at)));
  const page = await openConversation(id, agentId);
  await until(() => page.ids().length === 60);
  expect([page.start(), page.ids()[0]]).toEqual([91, 'a90']);
  page.askOlder();
  page.askOlder();
  page.askOlder();
  await until(() => page.start() === 0);
  expect(page.ids()).toHaveLength(151);
  expect(new Set(page.ids()).size).toBe(151);

  // A page that comes back gets all from the first one it had.
  const back = await openConversation(id, agentId, 'a20');
  await until(() => back.ids().length > 0);
  expect([back.start(), back.ids().length]).toEqual([21, 130]);

  fake.say(agentId, answer(149, 'Longer'), answer(150));
  await until(() => page.ids().length === 152);
  expect(page.outputs.at(-1)).toEqual({
    type: 'items',
    start: 150,
    items: [answer(149, 'Longer'), answer(150)],
    replaces: 'end',
  });
});

test('a conversation says when its machine is away, and when it can not be read', async () => {
  const { id, agentId } = await startAgent('Work');
  const page = await openConversation(id, agentId);
  await until(() => page.ids().length === 1);
  fake.setUnreachable('laptop', 'no_answer');
  await until(() => page.outputs.at(-1)?.type === 'waiting');
  fake.setUnreachable('laptop');
  await until(() => page.outputs.at(-1)?.type === 'items');
  expect(page.ids()).toHaveLength(1);
  fake.hideConversation(agentId);
  await until(() => page.outputs.at(-1)?.type === 'unreadable');
});

test('only a real picture of this agent can be seen, whatever it is called', async () => {
  const { id, agentId } = await startAgent('Work');
  const other = await startAgent('Side');
  const path = `/api/w/${id}/agents/${agentId}`;
  const put = async (name: string, content: string) => {
    const body = { name, content: Buffer.from(content, 'latin1').toString('base64') };
    const answer = await hub.request('POST', `${path}/files`, { session, body });
    expect(answer.status).toBe(200);
  };
  const get = (name: string, at = path) =>
    hub.request('GET', `${at}/pictures/${encodeURIComponent(name)}`, { session });

  const pictures = {
    'image/png': '\x89PNG\r\n\x1a\nrest',
    'image/jpeg': '\xff\xd8\xff\xe0rest',
    'image/gif': 'GIF89a rest',
    'image/webp': 'RIFF\x10\x00\x00\x00WEBPVP8 ',
  };
  for (const [type, content] of Object.entries(pictures)) {
    const name = `${type.replace('/', '-')}.html`;
    await put(name, content);
    const answer = await get(name);
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe(type);
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await answer.arrayBuffer()).toString('latin1')).toBe(content);
  }
  await put('drawing.png', '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
  await put('page.png', '<!doctype html><script>1</script>');
  await put('empty.png', '');
  for (const name of ['drawing.png', 'page.png', 'empty.png', 'none.png', '../x.png']) {
    expect((await get(name)).status).toBe(404);
  }
  const elsewhere = await get('image-gif.html', `/api/w/${other.id}/agents/${other.agentId}`);
  expect(elsewhere.status).toBe(404);
  expect((await hub.request('GET', `${path}/pictures/image-gif.html`)).status).toBe(401);

  // It stays when the agent stops, and is told apart from a machine that sleeps.
  expect((await hub.request('POST', `${path}/stop`, { session })).status).toBe(200);
  expect((await get('image-gif.html')).status).toBe(200);
  fake.setUnreachable('laptop', 'no_answer');
  const asleep = await get('image-gif.html');
  expect(asleep.status).toBe(502);
  expect(await asleep.text()).toContain('laptop');
  fake.setUnreachable('laptop');
});

test('a file of 5 MB reaches an agent, and nothing else may be that large', async () => {
  const { id, agentId } = await startAgent('Work');
  const path = `/api/w/${id}/agents/${agentId}`;
  const content = Buffer.alloc(largestAttachment).toString('base64');
  const put = await hub.request('POST', `${path}/files`, {
    session,
    body: { name: 'photo.png', content },
  });
  expect(await readAs(attachFileRoute, put)).toEqual({
    path: expect.stringMatching(/attachments\/.+\/photo\.png$/),
  });
  const tooLarge = Buffer.alloc(largestAttachment + 9_000).toString('base64');
  for (const [route, body] of [
    ['files', { name: 'photo.png', content: tooLarge }],
    ['prompt', { text: content }],
  ] as const) {
    const refused = await hub.request('POST', `${path}/${route}`, { session, body });
    expect(refused.status).toBeGreaterThanOrEqual(400);
  }
});
