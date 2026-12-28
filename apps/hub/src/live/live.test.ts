import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  addMachineRoute,
  createWorkspaceRoute,
  type LiveEvent,
  liveEventSchema,
} from '@eng/contracts';
import { createFakeMachines, fakeFingerprint } from '@eng/testing';
import pino from 'pino';
import { serve } from '../serve';
import { stopServer } from '../stop-server';
import { createTestHub, readAs, type TestHub } from '../test-hub';
import { createLiveSockets } from './live-sockets';
import { watchMachines } from './machine-presence';

const everyMs = 30;
const logger = pino({ level: 'silent' });
const clock = { now: () => new Date() };

let hub: TestHub;
let network: ReturnType<typeof createFakeMachines>;
let live: ReturnType<typeof createLiveSockets>;
let presence: ReturnType<typeof watchMachines>;
let server: ReturnType<typeof serve>;
let session: string;
let sockets: WebSocket[];

beforeEach(async () => {
  network = createFakeMachines(['laptop', 'spare']);
  hub = await createTestHub({ machines: network.machines });
  session = await hub.setUp();
  const { contexts, login } = hub.storage;
  live = createLiveSockets({ sessions: login.sessions, clock });
  presence = watchMachines({ machines: network.machines, contexts, live, logger, everyMs });
  server = serve({ host: '127.0.0.1', port: 0, logger, live, fetch: hub.app.fetch });
  sockets = [];
});

afterEach(async () => {
  for (const socket of sockets) socket.close();
  presence.stop();
  live.close();
  await stopServer(server, 1_000);
  await hub.close();
});

async function createWorkspace(name: string, device: string) {
  const body = { name, colour: 'teal' };
  const created = await hub.request('POST', '/api/workspaces', { session, body });
  const { id } = await readAs(createWorkspaceRoute, created);
  const machine = { device, login: { user: 'sam', fingerprint: fakeFingerprint(device) } };
  const added = await hub.request('POST', `/api/w/${id}/machines`, { session, body: machine });
  return { id, machineId: (await readAs(addMachineRoute, added)).id };
}

function open(workspaceId: string, { token = session, origin = server.url.origin } = {}) {
  const address = new URL(`/api/w/${workspaceId}/live`, server.url);
  address.protocol = 'ws:';
  const socket = new WebSocket(address, {
    headers: { origin, cookie: `__Host-eng-session=${token}` },
  });
  sockets.push(socket);
  const events: LiveEvent[] = [];
  const closed = Promise.withResolvers<number>();
  const opened = Promise.withResolvers<boolean>();
  socket.onopen = () => opened.resolve(true);
  socket.onmessage = ({ data }) => events.push(liveEventSchema.parse(JSON.parse(data)));
  socket.onclose = ({ code }) => {
    opened.resolve(false);
    closed.resolve(code);
  };
  return { socket, events, opened: opened.promise, closed: closed.promise };
}

async function until(isTrue: () => boolean) {
  for (let tries = 0; tries < 200; tries += 1) {
    if (isTrue()) return;
    await Bun.sleep(10);
  }
  throw new Error('It did not happen within 2 s');
}

test('a machine that sleeps and wakes shows without asking again', async () => {
  const { id, machineId } = await createWorkspace('Work', 'laptop');
  const page = open(id);
  const isLast = (online: boolean) => {
    const last = page.events.at(-1);
    return last?.type === 'machines_online' && last.online[machineId] === online;
  };
  await until(() => isLast(true));
  expect(
    presence.isOnline({
      device: 'laptop',
      login: { user: 'sam', hostKey: 'ssh-ed25519 laptop' },
    }),
  ).toBe(true);
  network.device('laptop').awake = false;
  await until(() => isLast(false));
  network.device('laptop').awake = true;
  await until(() => isLast(true));
});

test('one missed answer is not sleep', async () => {
  const { id, machineId } = await createWorkspace('Work', 'laptop');
  const page = open(id);
  await until(() => page.events.length > 0);
  let asked = 0;
  network.machines.directory.answers = async () => ++asked % 2 === 0;
  await until(() => asked > 6);
  expect(
    page.events.every((event) => event.type === 'machines_online' && event.online[machineId]),
  ).toBe(true);
});

test('a page gets only what belongs to its workspace', async () => {
  const work = await createWorkspace('Work', 'laptop');
  const side = await createWorkspace('Side', 'spare');
  const pages = [open(work.id), open(side.id)];
  await until(() => pages.every(({ events }) => events.length > 2));
  for (const [index, { machineId }] of [work, side].entries()) {
    for (const event of pages[index]?.events ?? []) {
      expect(event.type).toBe('machines_online');
      if (event.type === 'machines_online') expect(Object.keys(event.online)).toEqual([machineId]);
    }
  }
});

test('a page that opens later starts with what is known', async () => {
  const { id } = await createWorkspace('Work', 'laptop');
  const first = open(id);
  await until(() => first.events.length > 0);
  network.machines.directory.answers = () => new Promise(() => {});
  await Bun.sleep(everyMs * 2);
  const second = open(id);
  await until(() => second.events.length === 1);
});

test('no page of another site, without a session or in an unknown workspace can open one', async () => {
  const { id } = await createWorkspace('Work', 'laptop');
  expect(await open(id).opened).toBe(true);
  expect(await open(id, { origin: 'https://evil.example' }).opened).toBe(false);
  expect(await open(id, { origin: 'http://127.0.0.1:1' }).opened).toBe(false);
  expect(await open(id, { token: 'made-up' }).opened).toBe(false);
  expect(await open('nope').opened).toBe(false);
  // Without an origin it is no browser.
  const plain = await fetch(new URL(`/api/w/${id}/live`, server.url), {
    headers: {
      cookie: `__Host-eng-session=${session}`,
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      'sec-websocket-version': '13',
    },
  });
  expect(plain.status).toBe(403);
});

test('signing out ends the open page before it gets anything more', async () => {
  const { id } = await createWorkspace('Work', 'laptop');
  const page = open(id);
  await until(() => page.events.length > 0);
  expect((await hub.request('POST', '/api/logout', { session })).status).toBe(200);
  const before = page.events.length;
  expect(await page.closed).toBe(4401);
  expect(page.events.length - before).toBeLessThanOrEqual(1);
});

test('nothing is asked while nobody looks', async () => {
  const { id } = await createWorkspace('Work', 'laptop');
  let asked = 0;
  network.machines.directory.answers = async () => {
    asked += 1;
    return true;
  };
  await Bun.sleep(everyMs * 3);
  expect(asked).toBe(0);
  const page = open(id);
  await until(() => asked > 0);
  page.socket.close();
  await page.closed;
  await Bun.sleep(everyMs * 3);
  const before = asked;
  await Bun.sleep(everyMs * 4);
  expect(asked).toBe(before);
});
