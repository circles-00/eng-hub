import { expect, test } from 'bun:test';
import { stopServer } from './stop-server';

function serve(fetch: () => Promise<Response>) {
  return Bun.serve({ hostname: '127.0.0.1', port: 0, fetch });
}

test('lets an open request finish', async () => {
  const arrived = Promise.withResolvers<void>();
  const server = serve(async () => {
    arrived.resolve();
    await Bun.sleep(100);
    return new Response('done');
  });
  const response = fetch(server.url);
  await arrived.promise;

  expect(await stopServer(server, 5_000)).toBe(true);
  expect(await (await response).text()).toBe('done');
});

test('gives up on a request that never finishes', async () => {
  const arrived = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<Response>();
  const server = serve(() => {
    arrived.resolve();
    return answer.promise;
  });
  const response = fetch(server.url).catch(() => undefined);
  await arrived.promise;

  expect(await stopServer(server, 50)).toBe(false);

  answer.resolve(new Response());
  await response;
});
