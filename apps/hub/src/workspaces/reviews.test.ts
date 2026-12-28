import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  addProjectRoute,
  addRemarkRoute,
  checkConnectionRoute,
  continueSubmissionRoute,
  createWorkspaceRoute,
  listAuditRoute,
  listChangesRoute,
  openChangeRoute,
  readPatchesRoute,
  readPendingReviewRoute,
  saveConnectionRoute,
  stopSubmissionRoute,
  submitReviewRoute,
} from '@eng/contracts';
import { openForge } from '@eng/forge';
import {
  addNote,
  addWorldChange,
  createForgeWorld,
  publishedBy,
  requestReview,
  samplePatch,
  serveGitlab,
  worldFile,
} from '@eng/testing';
import { createTestHub, messageFrom, readAs, type TestHub } from '../test-hub';

// The whole hub on real files, talking over HTTP to a GitLab on this computer.

const token = 'glpat-secret';
const address = 'https://gitlab.example.com';
let hub: TestHub;
let session: string;
let world: ReturnType<typeof createForgeWorld>;
let gitlab: ReturnType<typeof serveGitlab>;

beforeEach(async () => {
  world = createForgeWorld();
  gitlab = serveGitlab(world, token);
  hub = await createTestHub({
    // The contract wants HTTPS, which the pretend GitLab doesn't have.
    openForge: (connection) => {
      expect(connection.address).toBe(address);
      return openForge({ ...connection, address: gitlab.url.origin });
    },
  });
  session = await hub.setUp();
});

afterEach(async () => {
  gitlab.stop(true);
  await hub.close();
});

const send = (method: string, path: string, body?: unknown) =>
  hub.request(method, path, { session, body });

async function connect(wanted = {}) {
  const created = await send('POST', '/api/workspaces', { name: 'Acme', colour: 'teal' });
  const { id } = await readAs(createWorkspaceRoute, created);
  const inside = `/api/w/${id}`;
  const body = { service: 'gitlab', label: 'Work', token, address: `${address}/`, ...wanted };
  const connection = await readAs(
    saveConnectionRoute,
    await send('POST', `${inside}/connections`, body),
  );
  return { inside, connection };
}

test('a review goes from the list to GitLab', async () => {
  const change = addWorldChange(world, { title: 'Sum prices' });
  requestReview(change, 'sam', '2026-01-03T09:00:00.000Z');
  addNote(change);
  const { inside, connection } = await connect();
  const checked = await send('POST', `${inside}/connections/${connection.id}/check`);
  expect(await readAs(checkConnectionRoute, checked)).toEqual({ account: 'sam' });

  const project = { connectionId: connection.id, repository: 'acme/web' };
  const added = await send('POST', `${inside}/projects`, project);
  expect(await readAs(addProjectRoute, added)).toMatchObject({ baseBranch: 'main' });

  const lists = await readAs(listChangesRoute, await send('GET', `${inside}/changes`));
  const [listed] = lists.groups[0]?.changes ?? [];
  expect(listed).toMatchObject({ title: 'Sum prices', review: 'new', checks: 'passed' });

  const path = `${inside}/changes/${listed?.id}`;
  const opened = await readAs(openChangeRoute, await send('GET', path));
  expect(opened.threads).toHaveLength(1);
  const commit = opened.headCommit;
  const patches = await send('GET', `${path}/patches?commit=${commit}`);
  expect((await readAs(readPatchesRoute, patches)).patches[0]?.patch).toBe(samplePatch);

  const place = { kind: 'lines', path: 'src/total.ts', side: 'old', start: 2, end: 2 } as const;
  const remark = { commit, place, text: 'Keep this.' };
  await readAs(addRemarkRoute, await send('POST', `${path}/remarks`, remark));
  const pending = await readAs(readPendingReviewRoute, await send('GET', `${path}/pending-review`));
  const { comments } = pending;
  const review = { commit, comments, verdict: 'approve', summary: 'Nearly there.' };
  const submitted = await readAs(
    submitReviewRoute,
    await send('POST', `${path}/submissions`, review),
  );
  expect(submitted).toMatchObject({ state: 'posted', problem: null });
  expect(submitted.comments[0]?.url).toContain('/acme/web/-/merge_requests/1#note_');
  expect(publishedBy(world, change)).toEqual({
    notes: [
      { body: 'Keep this.', place },
      { body: 'Nearly there.', place: { kind: 'change' } },
    ],
    verdicts: ['comment', 'approve'],
  });

  const audit = await send('GET', `${inside}/audit`);
  const text = JSON.stringify(await readAs(listAuditRoute, audit));
  expect(text).toContain('acme/web !1 on GitLab: 1 comment, summary, approval');
  expect([text, ...hub.logLines].join('\n')).not.toContain(token);
});

test('an interrupted review survives a restart, waits for the user, and is posted once', async () => {
  const change = addWorldChange(world);
  requestReview(change, 'sam', '2026-01-03T09:00:00.000Z');
  const { inside } = await connect();
  const lists = await readAs(listChangesRoute, await send('GET', `${inside}/changes`));
  const path = `${inside}/changes/${lists.groups[0]?.changes[0]?.id}`;
  const { headCommit: commit } = await readAs(openChangeRoute, await send('GET', path));

  // GitLab publishes the review, and goes away before the hub can see that.
  const review = { commit, comments: [], verdict: 'comment', summary: 'Fine.' };
  const publish = change.notes.push.bind(change.notes);
  change.notes.push = (...notes) => {
    world.outage = 'down';
    return publish(...notes);
  };
  const submitted = await send('POST', `${path}/submissions`, review);
  const { id } = await readAs(submitReviewRoute, submitted);
  await hub.restart(async () => undefined);
  world.outage = undefined;

  const { steps } = world;
  const { submission } = await readAs(openChangeRoute, await send('GET', `${path}?saved=yes`));
  expect(submission).toMatchObject({ id, state: 'interrupted', unfinished: true });
  expect(world.steps).toBe(steps);
  const continued = await send('POST', `${path}/submissions/${id}/continue`);
  expect(await readAs(continueSubmissionRoute, continued)).toMatchObject({ state: 'posted' });
  expect(publishedBy(world, change).notes).toHaveLength(1);
});

test.each([true, false])(
  'stopping an interrupted GitLab approval-only review reports whether it was recorded (carried out: %p)',
  async (carriedOut) => {
    const change = addWorldChange(world);
    requestReview(change, 'sam', '2026-01-03T09:00:00.000Z');
    const { inside } = await connect();
    const lists = await readAs(listChangesRoute, await send('GET', `${inside}/changes`));
    const path = `${inside}/changes/${lists.groups[0]?.changes[0]?.id}`;
    const { headCommit: commit } = await readAs(openChangeRoute, await send('GET', path));

    world.loseAnswer = { step: world.writes + 1, carriedOut, of: 'writes' };
    const review = { commit, comments: [], verdict: 'approve', summary: '' };
    const submitted = await readAs(
      submitReviewRoute,
      await send('POST', `${path}/submissions`, review),
    );
    expect(submitted).toMatchObject({ state: 'interrupted', unfinished: true });

    const stopped = await readAs(
      stopSubmissionRoute,
      await send('POST', `${path}/submissions/${submitted.id}/stop`),
    );
    expect(stopped).toMatchObject({
      state: carriedOut ? 'posted' : 'not_posted',
      unfinished: false,
    });
    expect(publishedBy(world, change).verdicts).toEqual(carriedOut ? ['approve'] : []);
  },
);

test('a change with 300 files and 20,000 changed lines opens quickly', async () => {
  const lines = Array.from({ length: 67 }, (_, index) => `+const value${index} = ${index};`);
  const patch = ['@@ -0,0 +1,67 @@', ...lines].join('\n');
  const files = Array.from({ length: 300 }, (_, index) => worldFile(`src/f${index}.ts`, patch));
  requestReview(addWorldChange(world, { files }), 'sam', '2026-01-03T09:00:00.000Z');
  const { inside } = await connect();
  const lists = await readAs(listChangesRoute, await send('GET', `${inside}/changes`));
  const path = `${inside}/changes/${lists.groups[0]?.changes[0]?.id}`;

  const startedAt = performance.now();
  const opened = await readAs(openChangeRoute, await send('GET', path));
  const first = await send('GET', `${path}/patches?commit=${opened.headCommit}`);
  expect((await readAs(readPatchesRoute, first)).patches.length).toBeGreaterThan(50);
  expect(performance.now() - startedAt).toBeLessThan(1_500);
  expect(opened.files.reduce((sum, { additions }) => sum + additions, 0)).toBe(20_100);
});

test('an expired token is explained, in the list and when adding a project', async () => {
  const { inside, connection } = await connect();
  world.outage = 'token_refused';
  const lists = await readAs(listChangesRoute, await send('GET', `${inside}/changes`));
  expect(lists.sources[0]?.problem).toContain('It may have expired');
  const project = { connectionId: connection.id, repository: 'acme/web' };
  const response = await send('POST', `${inside}/projects`, project);
  expect(response.status).toBe(502);
  expect(await messageFrom(response)).toContain('It may have expired');
});

test.each([
  'http://gitlab.example.com',
  'https://user:pass@gitlab.example.com',
  'https://gitlab.example.com?x=1',
  'gitlab.example.com',
])('%s is refused as the address of a GitLab', async (wanted) => {
  const { inside } = await connect();
  const body = { service: 'gitlab', label: 'Other', token, address: wanted };
  expect((await send('POST', `${inside}/connections`, body)).status).toBe(400);
});

test.each(['acme', 'acme/../../user', 'acme/web?x=1'])(
  '%s is refused as a repository',
  async (repository) => {
    const { inside, connection } = await connect();
    const body = { connectionId: connection.id, repository };
    expect((await send('POST', `${inside}/projects`, body)).status).toBe(400);
  },
);
