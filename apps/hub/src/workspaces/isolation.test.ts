import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { join } from 'node:path';
import { createTestHub } from '../test-hub';

// Tries every route inside a workspace with another workspace's IDs. New routes are picked up by
// themselves: a parameter or body this file doesn't know yet makes the test fail and say so.

const hub = await createTestHub();
let session: string;

beforeAll(async () => {
  session = await hub.setUp();
});

afterAll(() => hub.close());

/** Something valid to send, for each route that takes a body. */
const bodies: Record<string, unknown> = {
  'POST /api/w/:workspaceId/connections': {
    service: 'gitlab',
    label: 'Added by the test',
    token: 'added-token',
  },
  'PUT /api/w/:workspaceId/connections/:connectionId/token': { token: 'replaced-token' },
};

const inWorkspace = '/api/w/:workspaceId/';
const routes = hub.app.routes
  .filter(({ method, path }) => method !== 'ALL' && path.startsWith(inWorkspace))
  .map(({ method, path }) => ({ method, path, name: `${method} ${path}` }));

async function send(method: string, path: string, body?: unknown) {
  const response = await hub.request(method, path, { session, body });
  return { status: response.status, text: await response.text() };
}

/** A workspace holding one of everything that has an ID, all of it containing `mark`. */
async function createFull(mark: string) {
  const workspace = JSON.parse(
    (await send('POST', '/api/workspaces', { name: mark, colour: 'teal' })).text,
  );
  const connection = JSON.parse(
    (
      await send('POST', `/api/w/${workspace.id}/connections`, {
        service: 'github',
        label: mark,
        token: `token-${mark}`,
      })
    ).text,
  );
  const ids: Record<string, string> = {
    workspaceId: workspace.id,
    connectionId: connection.id,
  };
  return { mark, ids };
}

function addressOf(path: string, ids: Record<string, string>): string {
  return path.replaceAll(/:(\w+)/g, (_, name) => {
    const id = ids[name];
    if (!id) throw new Error(`Add something with a ${name} to createFull in this test`);
    return id;
  });
}

/** Everything in the workspace's database, whatever tables it has. */
function contentsOf({ ids }: { ids: Record<string, string> }) {
  const file = join(hub.folder, 'data/workspaces', ids.workspaceId ?? '', 'workspace.sqlite');
  using database = new Database(file, { readonly: true });
  const tables = database
    .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all();
  return tables.map(({ name }) => [name, database.query(`SELECT * FROM "${name}"`).all()]);
}

let count = 0;

test('there are routes to try', () => {
  expect(routes.length).toBeGreaterThanOrEqual(5);
  const outside = hub.app.routes.filter(
    ({ path }) => path.includes(':workspaceId') && !path.startsWith(inWorkspace),
  );
  expect(outside.map(({ path }) => path)).toEqual(['/api/workspaces/:workspaceId']);
});

test.each(routes)('$name reaches only its own workspace', async ({ method, path, name }) => {
  count += 1;
  const mine = await createFull(`mine-${count}`);
  const theirs = await createFull(`theirs-${count}`);
  const before = contentsOf(theirs);
  const body = bodies[name];

  const { workspaceId, ...theirThings } = theirs.ids;
  const namesOneThing = path.slice(inWorkspace.length).includes(':');
  if (namesOneThing) {
    const ids = { ...mine.ids, ...theirThings };
    const crossed = await send(method, addressOf(path, ids), body);
    expect(crossed.status).toBe(404);
    expect(crossed.text).not.toContain(theirs.mark);
  }

  // The same request with its own IDs works, so it was the ID that was refused above.
  const own = await send(method, addressOf(path, mine.ids), body);
  if (own.status === 400) throw new Error(`Add a body for "${name}" to bodies: ${own.text}`);
  expect(own.status).toBe(200);
  expect(own.text).not.toContain(theirs.mark);
  expect(contentsOf(theirs)).toEqual(before);

  const unknown = addressOf(path, { ...mine.ids, workspaceId: 'nope' });
  expect((await send(method, unknown, body)).status).toBe(404);
});
