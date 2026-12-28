import { afterEach, describe, expect, test } from 'bun:test';
import {
  addWorldChange,
  createForgeWorld,
  type ForgeWorld,
  publishedBy,
  requestReview,
  samplePatch,
  serveGithub,
  serveGitlab,
  testForge,
  toReview,
  worldFile,
} from '@eng/testing';
import { createGithub } from './github/github';
import { createGitlab } from './gitlab/gitlab';

const token = 'secret-token';
const servers: { stop(force: boolean): unknown }[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function openGithub(world: ForgeWorld) {
  const server = serveGithub(world, token);
  servers.push(server);
  return createGithub({ token, baseUrl: server.url.origin, pauseMs: 0 });
}

function openGitlab(world: ForgeWorld, options = {}) {
  const server = serveGitlab(world, token, options);
  servers.push(server);
  return createGitlab({ token, address: server.url.origin, settleMs: 0 });
}

testForge('GitHub', openGithub);
testForge('GitLab', (world) => openGitlab(world));

const posting = { progress: undefined, saveProgress: () => undefined };
const line = (body: string) => ({
  place: { kind: 'lines', path: 'src/total.ts', side: 'new', start: 2, end: 2 } as const,
  body,
});

describe('GitHub', () => {
  test('a request to a team of the user names that team, and only that one', async () => {
    const world = createForgeWorld();
    world.teams = { 'acme/frontend': ['ana', 'sam'], 'acme/ops': ['ana', 'sammy'] };
    const change = addWorldChange(world);
    requestReview(change, 'acme/frontend', '2026-01-03T09:00:00.000Z');
    requestReview(change, 'acme/ops', '2026-01-04T09:00:00.000Z');
    const answer = await openGithub(world).listToReview();
    expect(answer).toMatchObject({
      value: [{ request: { at: '2026-01-03T09:00:00.000Z', groups: ['acme/frontend'] } }],
    });
  });

  test('a token that may not read teams or checks still lists the change', async () => {
    const world = createForgeWorld();
    world.teams = { 'acme/frontend': ['sam'] };
    world.mayReadDetails = false;
    const change = addWorldChange(world);
    requestReview(change, 'acme/frontend', '2026-01-03T09:00:00.000Z');
    expect(await openGithub(world).listToReview()).toMatchObject({
      ok: true,
      value: [{ checks: 'unknown', request: { groups: [] } }],
    });
  });

  test('remarks on the whole change become part of the text of the review', async () => {
    const world = createForgeWorld();
    const change = addWorldChange(world);
    const comments = [{ place: { kind: 'change' } as const, body: 'Add a test.' }];
    const review = toReview(change, { verdict: 'comment', summary: 'In short.', comments });
    const result = await openGithub(world).postReview(change, review, posting);
    expect(result.outcome).toBe('posted');
    expect(publishedBy(world, change).notes).toEqual([
      { body: 'In short.\n\nAdd a test.', place: { kind: 'change' } },
    ]);
  });

  test('approving your own pull request fails with nothing left behind', async () => {
    const world = createForgeWorld();
    const change = addWorldChange(world, { author: 'sam' });
    const review = toReview(change, { verdict: 'approve', comments: [line('Nice')] });
    const result = await openGithub(world).postReview(change, review, posting);
    expect(result).toMatchObject({ outcome: 'not_posted', problem: { kind: 'refused' } });
    expect(result.problem?.message).toContain('your own pull request');
    expect(change.pendingReview).toBeNull();
  });

  test('a review with many comments is sent in a few requests', async () => {
    const world = createForgeWorld();
    const change = addWorldChange(world);
    const comments = Array.from({ length: 50 }, (_, index) => line(`Comment ${index}`));
    const review = toReview(change, { verdict: 'comment', comments });
    const result = await openGithub(world).postReview(change, review, posting);
    expect(result.outcome).toBe('posted');
    expect(publishedBy(world, change).notes).toHaveLength(50);
    expect(world.steps).toBeLessThan(10);
  });
});

describe('GitLab', () => {
  test('a change waiting on an approval group of the user names the group', async () => {
    const world = createForgeWorld();
    world.teams = { 'acme/backend': ['sam'], 'acme/ops': ['ana'] };
    const change = addWorldChange(world);
    requestReview(change, 'acme/backend', '2026-01-03T09:00:00.000Z');
    requestReview(change, 'acme/ops', '2026-01-03T09:00:00.000Z');
    expect(await openGitlab(world).listOpen('acme/web')).toMatchObject({
      value: [{ request: { groups: ['acme/backend'] } }],
    });
    expect(await openGitlab(world, { isPaid: false }).listOpen('acme/web')).toMatchObject({
      value: [{ request: null }],
    });
  });

  test('a request for changes that GitLab does not record is reported', async () => {
    const world = createForgeWorld();
    const change = addWorldChange(world);
    const review = toReview(change, { verdict: 'request_changes', comments: [line('Fix this')] });
    const forge = openGitlab(world, { isPaid: false });
    const result = await forge.postReview(change, review, posting);
    expect(result).toMatchObject({
      outcome: 'partly_posted',
      comments: { c0: { state: 'posted' } },
      problem: { message: expect.stringContaining('GitLab Premium') },
    });
  });

  test('the approval is refused when the code changed after the comments went up', async () => {
    const world = createForgeWorld();
    const change = addWorldChange(world);
    const review = toReview(change, { verdict: 'approve', comments: [line('Nice')] });
    const forge = openGitlab(world);
    const push = {
      progress: undefined,
      saveProgress(progress: Record<string, unknown>) {
        if (progress.publishing) change.headCommit = 'e'.repeat(40);
      },
    };
    const result = await forge.postReview(change, review, push);
    expect(result).toMatchObject({ outcome: 'partly_posted', problem: { kind: 'refused' } });
    expect(publishedBy(world, change).verdicts).not.toContain('approve');
  });

  test('text that GitLab would run as a command is refused', async () => {
    const world = createForgeWorld();
    const change = addWorldChange(world);
    const comments = [line('Please\n/merge'), line('/api/users has no test')];
    const review = toReview(change, { verdict: 'comment', comments });
    const result = await openGitlab(world).postReview(change, review, posting);
    expect(result.outcome).toBe('not_posted');
    expect(result.comments).toMatchObject({ c0: { state: 'refused' }, c1: { state: 'waiting' } });
    expect(world.steps).toBe(1);
  });

  test('a published comment that is gone again is never sent twice', async () => {
    const world = createForgeWorld();
    const change = addWorldChange(world);
    const review = toReview(change, { verdict: 'comment', comments: [line('One'), line('Two')] });
    const forge = openGitlab(world);
    let saved = {};
    const saveProgress = (progress: object) => {
      saved = progress;
    };
    world.loseAnswer = { step: 7, carriedOut: true };
    const first = await forge.postReview(change, review, { progress: undefined, saveProgress });
    expect(first.outcome).toBe('interrupted');
    expect(change.notes).toHaveLength(2);
    change.notes.pop();
    const second = await forge.postReview(change, review, { progress: saved, saveProgress });
    expect(second.comments).toMatchObject({
      c0: { state: 'posted' },
      c1: { state: 'unconfirmed' },
    });
    expect(change.notes).toHaveLength(1);
  });

  test('file modes and generated files are told', async () => {
    const world = createForgeWorld();
    const values = { oldMode: '100644', newMode: '100755', generated: true };
    const change = addWorldChange(world, { files: [worldFile('run.sh', samplePatch, values)] });
    expect(await openGitlab(world).readDiff(change)).toMatchObject({ value: { files: [values] } });
  });

  test.each([true, false])(
    'stopping an interrupted verdict-only request for changes reports accurately (carried out: %p)',
    async (carriedOut) => {
      const world = createForgeWorld();
      const change = addWorldChange(world);
      requestReview(change, 'sam', '2026-01-03T09:00:00.000Z');
      const review = toReview(change, { verdict: 'request_changes' });
      const forge = openGitlab(world);
      let saved: Record<string, string | number | boolean | null> | undefined;
      world.loseAnswer = { step: 1, carriedOut, of: 'writes' };
      const first = await forge.postReview(change, review, {
        progress: undefined,
        saveProgress(progress) {
          saved = { ...progress };
        },
      });
      expect(first.outcome).toBe('interrupted');
      expect(saved).toBeDefined();
      if (!saved) return;
      const stopped = await forge.stopReview(change, review, saved);
      expect(stopped.outcome).toBe(carriedOut ? 'posted' : 'not_posted');
    },
  );

  test.each([
    ['approve', true, 'posted'],
    ['approve', false, 'partly_posted'],
    ['request_changes', true, 'posted'],
  ] as const)(
    'stopping a %s review with comments after the verdict step (carried out: %p) reports %s',
    async (verdict, carriedOut, expected) => {
      const world = createForgeWorld();
      const change = addWorldChange(world);
      requestReview(change, 'sam', '2026-01-03T09:00:00.000Z');
      const review = toReview(change, { verdict, comments: [line('Looks fine')] });
      const forge = openGitlab(world);
      let saved: Record<string, string | number | boolean | null> | undefined;
      // Write 1: create draft, write 2: bulk_publish, write 3 (approve only): POST /approve.
      const step = verdict === 'approve' ? 3 : 2;
      world.loseAnswer = { step, carriedOut, of: 'writes' };
      const first = await forge.postReview(change, review, {
        progress: undefined,
        saveProgress(progress) {
          saved = { ...progress };
        },
      });
      expect(first.outcome).toBe(verdict === 'approve' ? 'partly_posted' : 'interrupted');
      expect(saved).toBeDefined();
      if (!saved) return;
      const stopped = await forge.stopReview(change, review, saved);
      expect(stopped.outcome).toBe(expected);
      expect(stopped.comments).toMatchObject({ c0: { state: 'posted' } });
    },
  );
});

test('a token never appears in a problem, and never goes to another address', async () => {
  const seen: (string | null)[] = [];
  const other = Bun.serve({
    port: 0,
    fetch(request) {
      seen.push(request.headers.get('authorization'));
      return Response.json({});
    },
  });
  const redirecting = Bun.serve({
    port: 0,
    fetch: () => Response.redirect(`${other.url.origin}/api/v4/user`, 302),
  });
  servers.push(other, redirecting);
  const answer = await createGitlab({ token, address: redirecting.url.origin }).whoAmI();
  expect(answer).toMatchObject({ ok: false, problem: { kind: 'unexpected' } });
  expect(seen).toEqual([]);

  redirecting.stop(true);
  const unreachable = await createGitlab({ token, address: redirecting.url.origin }).whoAmI();
  expect(unreachable).toMatchObject({ ok: false, problem: { kind: 'unreachable' } });
  expect(JSON.stringify([answer, unreachable])).not.toContain(token);
});
