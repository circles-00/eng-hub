import { describe, expect, test } from 'bun:test';
import type { Place, Verdict } from '@eng/contracts';
import type {
  CommentToPost,
  Forge,
  PostedPlace,
  PostingProgress,
  PostingResult,
  ReviewToPost,
} from '@eng/core';
import { findLine, parseHunks } from '@eng/diff';
import {
  addNote,
  addWorldChange,
  createForgeWorld,
  type ForgeWorld,
  publishedBy,
  requestReview,
  samplePatch,
  type WorldChange,
  worldFile,
} from '../fakes/forge-world';

/** Runs against anything that shows a world as a forge. */
export function testForge(name: string, open: (world: ForgeWorld) => Forge) {
  function start() {
    const world = createForgeWorld();
    return { world, forge: open(world) };
  }

  async function read<Value>(
    reading: Promise<{ ok: true; value: Value } | { ok: false; problem: { message: string } }>,
  ): Promise<Value> {
    const result = await reading;
    if (!result.ok) throw new Error(result.problem.message);
    return result.value;
  }

  describe(`${name}: lists`, () => {
    test('a requested review has the time of the last request', async () => {
      const { world, forge } = start();
      const change = addWorldChange(world, { title: 'Sum prices', draft: true });
      requestReview(change, 'sam', '2026-01-03T09:00:00.000Z');
      requestReview(change, 'sam', '2026-01-04T09:00:00.000Z');
      addWorldChange(world);

      expect(await read(forge.listToReview())).toEqual([
        {
          repository: 'acme/web',
          number: 1,
          title: 'Sum prices',
          author: 'ana',
          url: expect.stringContaining('acme/web'),
          createdAt: '2026-01-01T09:00:00.000Z',
          updatedAt: '2026-01-02T09:00:00.000Z',
          draft: true,
          sourceBranch: 'feature-1',
          targetBranch: 'main',
          headCommit: change.headCommit,
          fromFork: false,
          size: { files: 1, additions: 2, deletions: 1 },
          checks: 'passed',
          conflicts: false,
          changesRequested: [],
          approvals: { by: [], enough: true },
          mine: false,
          request: { at: '2026-01-04T09:00:00.000Z', groups: [] },
          reviewed: null,
        },
      ]);
    });

    test('a change stays listed after the review, without a request', async () => {
      const { world, forge } = start();
      const change = addWorldChange(world);
      requestReview(change, 'sam', '2026-01-03T09:00:00.000Z');
      await post(forge, change, { verdict: 'comment', summary: 'Looks fine.' });
      const [listed] = await read(forge.listToReview());
      expect(listed?.request).toBeNull();
      expect(listed?.reviewed).not.toBeNull();
    });

    test('mine and all open changes come from every page', async () => {
      const { world, forge } = start();
      for (let index = 0; index < 120; index += 1) {
        addWorldChange(world, { author: index % 2 ? 'sam' : 'ana' });
      }
      addWorldChange(world, { open: false });
      const mine = await read(forge.listMine());
      expect(mine).toHaveLength(60);
      expect(mine.every((change) => change.mine)).toBe(true);
      expect(await read(forge.listOpen('acme/web'))).toHaveLength(120);
    });

    test.each([
      ['none', 'none'],
      ['running', 'running'],
      ['failed', 'failed'],
    ] as const)('checks that are %s', async (checks, expected) => {
      const { world, forge } = start();
      addWorldChange(world, { author: 'sam', checks });
      expect((await read(forge.listMine()))[0]?.checks).toBe(expected);
    });
  });

  describe(`${name}: reading`, () => {
    test('conflicts and standing requests for changes are told', async () => {
      const { world, forge } = start();
      const commit = 'abc';
      const change = addWorldChange(world, { author: 'sam', conflicts: true, fromFork: true });
      requestReview(change, 'ana', '2026-01-03T09:00:00.000Z');
      for (const request of change.requests) request.open = false;
      change.reviews.push({ author: 'ana', verdict: 'request_changes', commit });
      const listed = async () => (await read(forge.listMine()))[0];
      expect(await listed()).toMatchObject({
        conflicts: true,
        fromFork: true,
        changesRequested: [{ by: 'ana', askedAgain: false }],
      });

      requestReview(change, 'ana', '2026-01-04T09:00:00.000Z');
      change.conflicts = false;
      const again = await listed();
      expect(again?.conflicts).toBe(false);
      // GitLab takes the request for changes away once the reviewer is asked again.
      expect(again?.changesRequested.every(({ askedAgain }) => askedAgain)).toBe(true);

      for (const request of change.requests) request.open = false;
      change.reviews.push({ author: 'ana', verdict: 'approve', commit });
      expect((await listed())?.changesRequested).toEqual([]);
    });

    test('approvals that stand are told, and whether more are needed', async () => {
      const { world, forge } = start();
      const commit = 'abc';
      const change = addWorldChange(world, { author: 'sam', approvalsNeeded: 2 });
      const listed = async () => (await read(forge.listMine()))[0]?.approvals;
      expect(await listed()).toEqual({ by: [], enough: false });
      change.reviews.push({ author: 'ana', verdict: 'approve', commit });
      change.reviews.push({ author: 'ana', verdict: 'comment', commit });
      expect(await listed()).toEqual({ by: ['ana'], enough: false });
      change.reviews.push({ author: 'ben', verdict: 'approve', commit });
      expect(await listed()).toEqual({ by: ['ana', 'ben'], enough: true });
      expect((await read(forge.readChange(change))).approvals.by).toEqual(['ana', 'ben']);
      change.reviews.push({ author: 'ana', verdict: 'request_changes', commit });
      expect(await listed()).toEqual({ by: ['ben'], enough: false });
    });

    test('commits have the date they were written, and merges are told from others', async () => {
      const { world, forge } = start();
      const change = addWorldChange(world);
      expect(await read(forge.readCommits(change))).toEqual([]);
      const at = (index: number) => new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString();
      change.commits = Array.from({ length: 130 }, (_, index) => ({
        ...{ subject: `Step ${index}`, authoredAt: at(index), isMerge: index === 129 },
      }));
      const commits = await read(forge.readCommits(change));
      const newest = commits.toSorted((a, b) => b.authoredAt.localeCompare(a.authoredAt));
      expect(newest).toEqual(change.commits.slice(-100).reverse());
    });

    test('the user and a repository are found', async () => {
      const { forge } = start();
      expect(await read(forge.whoAmI())).toBe('sam');
      expect(await read(forge.findRepository('acme/web'))).toEqual({
        repository: 'acme/web',
        url: expect.stringContaining('acme/web'),
        defaultBranch: 'main',
      });
      const missing = { ok: false, problem: { kind: 'not_found' } };
      expect(await forge.findRepository('acme/none')).toMatchObject(missing);
      expect(await forge.listOpen('acme/none')).toMatchObject(missing);
      expect(await forge.readChange({ repository: 'acme/web', number: 9 })).toMatchObject(missing);
    });

    test('every repository of the user is listed, over more than one page', async () => {
      const { world, forge } = start();
      for (let number = 1; number <= 120; number += 1) {
        world.repositories.set(`acme/part-${number}`, { defaultBranch: 'main', files: new Map() });
      }
      const names = await read(forge.listRepositories());
      expect(names).toHaveLength(121);
      expect(names).toContain('acme/web');
      expect(names).toContain('acme/part-120');
      world.repositories.set('other/site', { defaultBranch: 'main', files: new Map() });
      expect(await read(forge.listRepositories('acme'))).toHaveLength(121);
    });

    test('a change has its text, state and commits', async () => {
      const { world, forge } = start();
      const change = addWorldChange(world, { open: false, description: 'Why.' });
      expect(await read(forge.readChange(change))).toMatchObject({
        description: 'Why.',
        open: false,
        headCommit: change.headCommit,
        baseCommit: change.baseCommit,
      });
    });

    test('every file of a large change is read', async () => {
      const { world, forge } = start();
      const files = Array.from({ length: 230 }, (_, index) =>
        worldFile(`src/f${index}.ts`, samplePatch),
      );
      const change = addWorldChange(world, { files });
      const diff = await read(forge.readDiff(change));
      expect(diff.complete).toBe(true);
      expect(diff.files).toHaveLength(230);
      expect(diff.files[229]).toEqual(worldFile('src/f229.ts', samplePatch));
    });

    test('renamed, binary and very large files are told apart', async () => {
      const { world, forge } = start();
      const files = [
        worldFile('new.ts', null, { oldPath: 'old.ts', status: 'renamed' }),
        worldFile('logo.png', null, { omitted: 'binary', blob: 'a'.repeat(40) }),
        worldFile('data.json', null, { omitted: 'too_large' }),
        worldFile('gone.ts', '@@ -1 +0,0 @@\n-x', { status: 'removed' }),
      ];
      const change = addWorldChange(world, { files });
      const diff = await read(forge.readDiff(change));
      expect(diff.files.map(({ path, status, omitted }) => [path, status, omitted])).toEqual([
        ['new.ts', 'renamed', null],
        ['logo.png', 'modified', 'binary'],
        ['data.json', 'modified', 'too_large'],
        ['gone.ts', 'removed', null],
      ]);
      expect(diff.files.map(({ blob }) => blob)[1]).toBe('a'.repeat(40));
    });

    test('discussions keep their place, answers and state', async () => {
      const { world, forge } = start();
      const change = addWorldChange(world);
      const lines = { kind: 'lines', path: 'src/total.ts', side: 'new', start: 2, end: 3 } as const;
      const first = addNote(change, { place: lines, resolved: true });
      addNote(change, {
        place: lines,
        answers: first.id,
        author: 'sam',
        body: 'Done.',
        resolved: true,
      });
      addNote(change, {
        place: { kind: 'lines', path: 'src/total.ts', side: 'old', start: 2, end: 2 },
        outdated: true,
        headCommit: 'f'.repeat(40),
      });
      addNote(change, { place: { kind: 'file', path: 'src/total.ts' } });
      addNote(change, { body: 'Overall good.' });

      const threads = await read(forge.readThreads(change));
      expect(
        threads.map(({ place, outdated, resolved, comments }) => ({
          place,
          outdated,
          resolved,
          comments: comments.map(({ author, body, mine }) => ({ author, body, mine })),
        })),
      ).toEqual([
        {
          place: lines,
          outdated: false,
          resolved: true,
          comments: [
            { author: 'ana', body: 'Why not sum it directly?', mine: false },
            { author: 'sam', body: 'Done.', mine: true },
          ],
        },
        {
          place: { kind: 'lines', path: 'src/total.ts', side: 'old', start: 2, end: 2 },
          outdated: true,
          resolved: false,
          comments: [{ author: 'ana', body: 'Why not sum it directly?', mine: false }],
        },
        {
          place: { kind: 'file', path: 'src/total.ts' },
          outdated: false,
          resolved: false,
          comments: [{ author: 'ana', body: 'Why not sum it directly?', mine: false }],
        },
        {
          place: { kind: 'change' },
          outdated: false,
          resolved: false,
          comments: [{ author: 'ana', body: 'Overall good.', mine: false }],
        },
      ]);
    });

    test('a file is read at a commit, whatever its name', async () => {
      const { world, forge } = start();
      const path = 'src/a b/#ü?.ts';
      world.repositories.get('acme/web')?.files.set(`abc:${path}`, 'one\ntwo\n');
      expect(await read(forge.readFile('acme/web', path, 'abc'))).toBe('one\ntwo\n');
      expect((await forge.readFile('acme/web', 'nope.ts', 'abc')).ok).toBe(false);
    });

    test.each([
      ['token_refused', 'token_refused'],
      ['rate_limited', 'rate_limited'],
      ['down', 'unreachable'],
    ] as const)('when the forge answers %s, every reading says so', async (outage, kind) => {
      const { world, forge } = start();
      const change = addWorldChange(world);
      world.outage = outage;
      const answers = await Promise.all([
        forge.whoAmI(),
        forge.listRepositories(),
        forge.findRepository('acme/web'),
        forge.listToReview(),
        forge.listMine(),
        forge.listOpen('acme/web'),
        forge.readChange(change),
        forge.readDiff(change),
        forge.readThreads(change),
        forge.readCommits(change),
        forge.readFile('acme/web', 'a.ts', 'abc'),
      ]);
      for (const answer of answers) {
        expect(answer).toMatchObject({ ok: false, problem: { kind } });
        if (answer.ok || outage !== 'rate_limited') continue;
        expect(Date.parse(answer.problem.retryAt ?? '')).not.toBeNaN();
      }
    });
  });

  describe(`${name}: posting`, () => {
    const places: Place[] = [
      { kind: 'lines', path: 'src/total.ts', side: 'new', start: 3, end: 3 },
      { kind: 'lines', path: 'src/total.ts', side: 'old', start: 2, end: 2 },
      { kind: 'lines', path: 'src/total.ts', side: 'new', start: 1, end: 4 },
      { kind: 'file', path: 'src/total.ts' },
    ];
    // Two are the same on purpose.
    const comments = [...places, places[0] as Place].map((place, index) => ({
      place,
      body: index === 4 ? 'Comment 0  \n' : `Comment ${index}${index ? '' : '  \n'}`,
    }));
    const byBody = (a: { body: string }, b: { body: string }) => a.body.localeCompare(b.body);

    function expectPosted(world: ForgeWorld, change: WorldChange, verdict: Verdict) {
      const published = publishedBy(world, change);
      expect(
        published.notes.map((note) => ({ ...note, body: note.body.trimEnd() })).sort(byBody),
      ).toEqual(
        [...comments, { place: { kind: 'change' }, body: 'In short.' }]
          .map((note) => ({ ...note, body: note.body.trimEnd() }) as { body: string; place: Place })
          .sort(byBody),
      );
      expect(published.verdicts.at(-1)).toBe(verdict);
      expect(change.drafts).toEqual([]);
      expect(change.pendingReview).toBeNull();
    }

    test.each(['comment', 'approve', 'request_changes'] as const)(
      'a review with the verdict %s arrives whole, on the right lines',
      async (verdict) => {
        const { world, forge } = start();
        const change = addWorldChange(world);
        requestReview(change, 'sam', '2026-01-03T09:00:00.000Z');
        const { result } = await post(forge, change, { verdict, summary: 'In short.', comments });
        expect(result).toMatchObject({ outcome: 'posted', problem: null });
        expect(Object.values(result.comments).map(({ state }) => state)).toEqual(
          comments.map(() => 'posted'),
        );
        expectPosted(world, change, verdict);
      },
    );

    test('an approval needs no comments', async () => {
      const { world, forge } = start();
      const change = addWorldChange(world);
      expect((await post(forge, change, { verdict: 'approve' })).result.outcome).toBe('posted');
      expect(publishedBy(world, change)).toEqual({ notes: [], verdicts: ['approve'] });
    });

    test.each([true, false])(
      'whichever answer is lost (carried out: %p), trying again posts everything once',
      async (carriedOut) => {
        let lost = 0;
        for (let step = 1; ; step += 1) {
          const { world, forge } = start();
          const change = addWorldChange(world);
          requestReview(change, 'sam', '2026-01-03T09:00:00.000Z');
          world.loseAnswer = { step, carriedOut };
          const wanted = { verdict: 'approve', summary: 'In short.', comments } as const;
          let { result, progress } = await post(forge, change, wanted);
          if (world.steps < step) break;
          lost += 1;
          // The hub knows nothing but the progress it saved, as after a crash.
          for (let attempt = 0; attempt < 3 && result.outcome !== 'posted'; attempt += 1) {
            const isNew = result.outcome === 'not_posted';
            ({ result, progress } = await post(
              forge,
              change,
              wanted,
              isNew ? undefined : progress,
            ));
          }
          expect(result.outcome).toBe('posted');
          expectPosted(world, change, 'approve');
        }
        expect(lost).toBeGreaterThan(0);
      },
    );

    test.each([true, false])(
      'whichever answer is lost (carried out: %p), stopping leaves nothing behind',
      async (carriedOut) => {
        for (let step = 1; ; step += 1) {
          const { world, forge } = start();
          const change = addWorldChange(world);
          world.loseAnswer = { step, carriedOut };
          const wanted = { verdict: 'comment', summary: 'In short.', comments } as const;
          const { result, progress } = await post(forge, change, wanted);
          if (world.steps < step) break;
          if (result.outcome !== 'interrupted' || !progress) continue;
          const stopped = await forge.stopReview(change, toReview(change, wanted), progress);
          expect(change.drafts).toEqual([]);
          expect(change.pendingReview).toBeNull();
          const { notes } = publishedBy(world, change);
          expect(stopped.outcome).toBe(notes.length > 0 ? 'posted' : 'not_posted');
        }
      },
    );

    test.each([true, false])(
      'stopping an interrupted verdict-only approval reports whether it arrived (carried out: %p)',
      async (carriedOut) => {
        let checked = 0;
        for (let step = 1; ; step += 1) {
          const { world, forge } = start();
          const change = addWorldChange(world);
          world.loseAnswer = { step, carriedOut };
          const wanted = { verdict: 'approve' } as const;
          const { result, progress } = await post(forge, change, wanted);
          if (world.steps < step) break;
          if (result.outcome !== 'interrupted') continue;
          checked += 1;
          expect(progress).toBeDefined();
          if (!progress) continue;
          const stopped = await forge.stopReview(change, toReview(change, wanted), progress);
          expect(change.pendingReview).toBeNull();
          const { verdicts } = publishedBy(world, change);
          expect(stopped.outcome).toBe(verdicts.includes('approve') ? 'posted' : 'not_posted');
        }
        expect(checked).toBeGreaterThan(0);
      },
    );

    test('a comment the forge refuses stops the whole review before anyone sees it', async () => {
      const { world, forge } = start();
      const change = addWorldChange(world);
      const { result } = await post(forge, change, {
        verdict: 'approve',
        comments: [
          { place: places[0] as Place, body: 'Good place' },
          {
            place: { kind: 'lines', path: 'src/total.ts', side: 'new', start: 90, end: 90 },
            body: 'x',
          },
        ],
      });
      expect(result.outcome).toBe('not_posted');
      expect(result.comments).toMatchObject({ c0: { state: 'waiting' }, c1: { state: 'refused' } });
      expect(publishedBy(world, change)).toEqual({ notes: [], verdicts: [] });
      expect(change.drafts).toEqual([]);
      expect(change.pendingReview).toBeNull();
    });

    test('a review the user has begun on the forge itself is left alone', async () => {
      const { world, forge } = start();
      const change = addWorldChange(world);
      change.pendingReview = { id: 'PRR_theirs', commit: change.headCommit };
      const draft = { id: 1, body: 'Written on the site', place: places[0] as Place };
      change.drafts.push(draft);
      const { result, progress } = await post(forge, change, { verdict: 'comment', comments });
      expect(result.outcome).toBe('not_posted');
      expect(progress).toBeUndefined();
      expect(change.drafts).toEqual([draft]);
      expect(publishedBy(world, change).notes).toEqual([]);
    });
  });
}

interface Wanted {
  verdict: Verdict;
  summary?: string;
  comments?: readonly { place: Place; body: string }[];
}

export function toReview(
  change: WorldChange,
  { verdict, summary = '', comments = [] }: Wanted,
): ReviewToPost {
  const { baseCommit: base, headCommit: head } = change;
  return {
    commits: { base, start: base, head },
    verdict,
    summary,
    comments: comments.map(
      ({ place, body }, index): CommentToPost => ({ id: `c${index}`, place: posted(place), body }),
    ),
  };
}

function posted(place: Place): PostedPlace {
  if (place.kind === 'change') return place;
  if (place.kind === 'file') return { ...place, oldPath: place.path };
  const hunks = parseHunks(samplePatch);
  const at = (number: number) => {
    const line = findLine(hunks, place.side, number);
    return line
      ? { kind: line.kind, old: line.old, new: line.new }
      : ({ kind: 'added', old: number, new: number } as const);
  };
  return { ...place, oldPath: place.path, start: at(place.start), end: at(place.end) };
}

/** Posts, and gives the progress that was saved last. */
async function post(
  forge: Forge,
  change: WorldChange,
  wanted: Wanted,
  earlier?: PostingProgress,
): Promise<{ result: PostingResult; progress: PostingProgress | undefined }> {
  let progress = earlier;
  const result = await forge.postReview(change, toReview(change, wanted), {
    progress: earlier,
    saveProgress: (saved) => {
      progress = saved;
    },
  });
  return { result, progress };
}
