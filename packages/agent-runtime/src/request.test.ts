import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from './request';

async function ask(serve: (socket: Socket) => void, timeoutMs = 2_000) {
  const folder = await mkdtemp(join(tmpdir(), 'eng-request-'));
  const path = join(folder, 'socket');
  const server = createServer(serve);
  await new Promise<void>((resolve) => server.listen(path, resolve));
  try {
    return await request(path, 'ping', {}, timeoutMs);
  } finally {
    server.close();
    await rm(folder, { recursive: true });
  }
}

test('nobody there is known at once, and silence only after the time is up', async () => {
  const nobody = { ok: false, reason: 'no_server' } as const;
  expect(await request('/nowhere/socket', 'ping', {}, 2_000)).toEqual(nobody);
  // As SSH does for a socket that the machine doesn't have.
  expect(await ask((socket) => socket.end())).toEqual(nobody);
  expect(await ask((socket) => socket.destroy())).toEqual(nobody);
  expect(await ask(() => {}, 50)).toEqual({ ok: false, reason: 'silent' });
});

test('an answer can arrive in pieces, and be no answer at all', async () => {
  const pieces = ask((socket) => {
    socket.write('{"id":"1","result":');
    setTimeout(() => socket.end('{"type":"pong"}}\n'), 20);
  });
  expect(await pieces).toEqual({ ok: true, result: { type: 'pong' } });
  expect(await ask((socket) => socket.end('not json\n'))).toMatchObject({ reason: 'refused' });
  const refusal = '{"error":{"code":"gone","message":"No"}}\n';
  expect(await ask((socket) => socket.end(refusal))).toMatchObject({ code: 'gone' });
});
