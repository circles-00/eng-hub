import { expect, test } from 'bun:test';
import type { ChangeListName, Place } from '@eng/contracts';
import {
  addNote,
  addWorldChange,
  commitId,
  createFakeClock,
  createFakeForge,
  createFakeWorkspaceContexts,
  createForgeWorld,
  publishedBy,
  requestReview,
  samplePatch,
  type WorldChange,
  worldFile,
} from '@eng/testing';
import type { Forge, OpenForge } from '../ports/forge';
import type { StoredAgent } from '../ports/records';
import type { Result } from '../result';
import { removeConnection, saveConnection } from '../workspace/connections';
import { claimFixed, readFindingsToFix } from './findings-to-fix';
import { hideChanges, unhideChanges } from './hide';
import { createReviewInbox } from './inbox';
import { lookedAtChange, markViewed, openChange, readLines, readPatches } from './open-change';
import { addProject, removeProject } from './projects';
import {
  addFindings,
  addRemark,
  changeRemark,
  type NewFinding,
  removeRemark,
  toRemark,
} from './remarks';
import { createReviewSubmitter, readPendingReview } from './submissions';

const minute = 60_000;

function unwrap<Value>(result: Result<Value>): Value {
  if (!result.ok) throw new Error(result.problem.message);
  return result.value;
}

function start(wrap: (forge: Forge) => Forge = (forge) => forge) {
  const clock = createFakeClock();
  const workspace = createFakeWorkspaceContexts(clock).create('acme');
  const world = createForgeWorld();
  const opened: string[] = [];
  const openForge: OpenForge = ({ token }) => {
    opened.push(token);
    return wrap(createFakeForge(world));
  };
  const connection = unwrap(
    saveConnection(workspace, { service: 'github', label: 'Work', token: 'token-1' }),
  );
  const services = { openForge, clock };
  const inbox = createReviewInbox(services);
  const list = (name: ChangeListName = 'to_review', isUrgent = false) =>
    inbox.read(workspace, { list: name, isUrgent });
  const titles = async (name?: ChangeListName) => {
    clock.advance(minute);
    const { groups } = await list(name);
    return groups.map(({ repository, changes }) => [repository, ...changes.map((c) => c.title)]);
  };
  return {
    clock,
    workspace,
    world,
    opened,
    openForge,
    services,
    inbox,
    connection,
    list,
    titles,
    submitter: createReviewSubmitter(services),
    addProject: async (repository = 'acme/web') =>
      unwrap(await addProject(workspace, openForge, { connectionId: connection.id, repository })),
    /** Adds a change that asks for the user's review, and opens it. */
    async openNew(values: Partial<WorldChange> = {}) {
      const change = addWorldChange(world, values);
      requestReview(change, 'sam', '2026-01-03T09:00:00.000Z');
      await list('to_review', true);
      const id = workspace.changes.list().find(({ listed }) => listed.number === change.number)?.id;
      if (!id) throw new Error('Not listed');
      const open = async () => unwrap(await openChange(workspace, services, id, { saved: false }));
      await open();
      return { change, id, open };
    },
  };
}

type Hub = ReturnType<typeof start>;

const lines = (start: number, end = start): Place => ({
  kind: 'lines',
  path: 'src/total.ts',
  side: 'new',
  start,
  end,
});

const finding = (values: Partial<NewFinding> = {}): NewFinding => ({
  place: lines(2),
  severity: 'critical',
  text: 'This fails for an empty list.',
  explanation: null,
  evidence: null,
  suggestion: null,
  possibleDuplicateOf: null,
  ...values,
});

function push(change: WorldChange, name: string, files = change.files) {
  change.headCommit = commitId(name, change.number);
  change.files = files;
}

const patchWithLineAbove = [
  '@@ -1,3 +1,5 @@ total',
  '+// Prices are in cents.',
  ...samplePatch.split('\n').slice(1),
].join('\n');

/** Sends back what the submit screen shows. */
async function submitShown(
  { workspace, submitter }: Pick<Hub, 'workspace' | 'submitter'>,
  id: string,
  { verdict = 'comment', summary = '' }: { verdict?: 'comment' | 'approve'; summary?: string } = {},
) {
  const { commit, comments } = unwrap(readPendingReview(workspace, id));
  return submitter.submit(workspace, id, { commit, comments, verdict, summary });
}

test('changes to review are grouped by project, newest first', async () => {
  const hub = start();
  hub.world.repositories.set('acme/api', { defaultBranch: 'main', files: new Map() });
  const add = (title: string, createdAt: string, repository = 'acme/web') =>
    requestReview(addWorldChange(hub.world, { title, repository, createdAt }), 'sam', createdAt);
  add('Newest', '2026-01-04T09:00:00.000Z');
  add('Oldest', '2026-01-01T09:00:00.000Z', 'acme/api');
  add('Middle', '2026-01-03T09:00:00.000Z');
  addWorldChange(hub.world, { title: 'Not for me' });
  addWorldChange(hub.world, { title: 'My own', author: 'sam' });

  expect(await hub.titles()).toEqual([
    ['acme/web', 'Newest', 'Middle'],
    ['acme/api', 'Oldest'],
  ]);
  expect(await hub.titles('mine')).toEqual([['acme/web', 'My own']]);
  expect(await hub.titles('open')).toEqual([]);

  const project = await hub.addProject();
  expect((await hub.titles('open'))[0]).toHaveLength(5);
  const { groups, counts } = await hub.list();
  expect(groups.map(({ projectId }) => projectId)).toEqual([project.id, null]);
  expect(counts).toEqual({ to_review: 3, mine: 1, open: 4, hidden: 0, needsYou: 3 });
  unwrap(removeProject(hub.workspace, project.id));
  expect(await hub.titles('open')).toEqual([]);
});

test('a change that was saved before approvals were read has none until the next reading', async () => {
  const hub = start();
  const approved = { author: 'ana', verdict: 'approve' as const, commit: 'abc' };
  const { id } = await hub.openNew({ reviews: [approved] });
  const stored = hub.workspace.changes.find(id);
  if (!stored) throw new Error('It is gone');
  const { approvals: _, ...listed } = stored.listed;
  hub.workspace.changes.save({ ...stored, listed: listed as typeof stored.listed });
  const saved = async () =>
    unwrap(await openChange(hub.workspace, hub.services, id, { saved: true })).change.approvals;
  expect(await saved()).toEqual({ by: [], enough: false });
  await hub.list('to_review', true);
  expect(await saved()).toEqual({ by: ['ana'], enough: true });
});

test('a change is new, then waits for the author, then is updated', async () => {
  const hub = start();
  const { change, id } = await hub.openNew();
  const state = async () => {
    hub.clock.advance(minute);
    return (await hub.list()).groups[0]?.changes[0]?.review;
  };
  expect(await state()).toBe('new');
  unwrap(await submitShown(hub, id, { summary: 'Fine.' }));
  expect(await state()).toBe('waiting');
  expect((await hub.list()).counts.needsYou).toBe(0);
  push(change, 'second');
  expect(await state()).toBe('updated');
  requestReview(change, 'sam', '2026-01-06T09:00:00.000Z');
  expect(await state()).toBe('updated');
});

test('the forge is asked once a minute, unless the user wants it now', async () => {
  const hub = start();
  await Promise.all([hub.list(), hub.list()]);
  await hub.list();
  expect(hub.opened).toHaveLength(1);
  await hub.list('mine', true);
  expect(hub.opened).toHaveLength(2);
  hub.clock.advance(minute);
  await hub.inbox.read(hub.workspace, { list: 'mine', isUrgent: false, isSaved: true });
  expect(hub.opened).toHaveLength(2);
  hub.clock.advance(minute);
  await hub.list();
  expect(hub.opened).toHaveLength(3);
});

test('a forge that fails keeps its last list and says why, without hiding another', async () => {
  const hub = start();
  await hub.openNew({ title: 'Kept' });
  hub.world.outage = 'rate_limited';
  hub.clock.advance(minute);
  const { groups, sources } = await hub.list();
  expect(groups[0]?.changes[0]?.title).toBe('Kept');
  expect(sources).toEqual([
    {
      connectionId: hub.connection.id,
      label: 'Work',
      service: 'github',
      updatedAt: '2026-01-05T09:00:00.000Z',
      problem: 'The forge asked the hub to slow down.',
      retryAt: '2026-01-05T09:10:00.000Z',
    },
  ]);
  const asked = hub.opened.length;
  await hub.list('to_review', true);
  expect(hub.opened).toHaveLength(asked);

  hub.world.outage = undefined;
  hub.clock.advance(10 * minute);
  expect((await hub.list()).sources[0]?.problem).toBeNull();
});

test('hidden changes return only when a review is requested again', async () => {
  const hub = start();
  const { change, id } = await hub.openNew({ title: 'Old one' });
  unwrap(hideChanges(hub.workspace, hub.clock, [id]));
  push(change, 'second');
  expect(await hub.titles()).toEqual([]);
  expect(await hub.titles('hidden')).toEqual([['acme/web', 'Old one']]);
  expect((await hub.list()).counts).toMatchObject({ to_review: 0, hidden: 1, needsYou: 0 });

  requestReview(change, 'sam', '2026-01-06T09:00:00.000Z');
  hub.clock.advance(minute);
  expect((await hub.list()).groups[0]?.changes[0]).toMatchObject({ returned: true });

  unwrap(hideChanges(hub.workspace, hub.clock, [id]));
  expect(await hub.titles()).toEqual([]);
  unwrap(unhideChanges(hub.workspace, [id]));
  expect((await hub.list()).groups[0]?.changes[0]).toMatchObject({ returned: false });
  expect(hideChanges(hub.workspace, hub.clock, [id, 'nope']).ok).toBe(false);
});

test('a change opens with its files, discussion and patches', async () => {
  const hub = start();
  const files = [
    worldFile('src/total.ts', samplePatch),
    worldFile('a.png', null, { omitted: 'binary' }),
  ];
  const { change, id, open } = await hub.openNew({ files });
  addNote(change, { place: lines(3) });
  const opened = await open();
  expect(opened).toMatchObject({
    headCommit: change.headCommit,
    description: 'What this does.',
    complete: true,
    newCommits: null,
    problem: null,
    threads: [{ place: lines(3) }],
    files: [
      { path: 'src/total.ts', additions: 2, viewed: false, sinceLook: null },
      { path: 'a.png', omitted: 'binary' },
    ],
  });
  expect(readPatches(hub.workspace, id, { commit: change.headCommit, from: 0 })).toEqual({
    ok: true,
    value: {
      patches: [
        { path: 'src/total.ts', patch: samplePatch, newLines: [] },
        { path: 'a.png', patch: null, newLines: [] },
      ],
      next: null,
    },
  });
});

test('patches of a large change come in parts that miss nothing', async () => {
  const hub = start();
  const big = `@@ -0,0 +1 @@\n+${'x'.repeat(100_000)}`;
  const files = Array.from({ length: 7 }, (_, index) => worldFile(`f${index}`, big));
  const { change, id } = await hub.openNew({ files });
  const paths: string[] = [];
  let parts = 0;
  for (let from: number | null = 0; from !== null; parts += 1) {
    const part: { patches: { path: string }[]; next: number | null } = unwrap(
      readPatches(hub.workspace, id, { commit: change.headCommit, from }),
    );
    paths.push(...part.patches.map(({ path }) => path));
    from = part.next;
  }
  expect(paths).toEqual(files.map(({ path }) => path));
  expect(parts).toBe(3);
});

test('after new commits, untouched files stay viewed and the rest shows what is new', async () => {
  const hub = start();
  const files = [
    worldFile('src/total.ts', samplePatch),
    worldFile('src/other.ts', samplePatch),
    worldFile('src/gone.ts', samplePatch),
  ];
  const { change, id, open } = await hub.openNew({ files });
  const commit = change.headCommit;
  for (const path of ['src/total.ts', 'src/other.ts']) {
    unwrap(markViewed(hub.workspace, id, { commit, path, viewed: true }));
  }
  unwrap(lookedAtChange(hub.workspace, hub.clock, id, commit));

  // The same change to other.ts, further down because the target branch grew.
  const moved = samplePatch.replace('-1,3 +1,4', '-41,3 +41,4');
  push(change, 'second', [
    worldFile('src/total.ts', patchWithLineAbove),
    worldFile('src/other.ts', moved),
    worldFile('src/new.ts', samplePatch),
  ]);
  const opened = await open();
  expect(opened.newCommits).toEqual({
    lookedCommit: commit,
    lookedAt: '2026-01-05T09:00:00.000Z',
    gone: ['src/gone.ts'],
  });
  expect(opened.files.map(({ path, viewed, sinceLook }) => [path, viewed, sinceLook])).toEqual([
    ['src/total.ts', false, 'changed'],
    ['src/other.ts', true, 'same'],
    ['src/new.ts', false, 'new'],
  ]);
  const { patches } = unwrap(
    readPatches(hub.workspace, id, { commit: change.headCommit, from: 0 }),
  );
  expect(patches.map(({ newLines }) => newLines)).toEqual([[1], [], [2, 3]]);
  expect(readPatches(hub.workspace, id, { commit, from: 0 })).toMatchObject({
    problem: { code: 'conflict' },
  });
});

test('a file without lines only counts as changed when its content did', async () => {
  const hub = start();
  const omitted = (path: string, blob?: string) =>
    worldFile(path, null, { omitted: 'binary', ...(blob && { blob }) });
  const renamed = worldFile('new.ts', null, { oldPath: 'old.ts', status: 'renamed' });
  const { change, id, open } = await hub.openNew({
    files: [omitted('same.png', 'a'), omitted('other.png', 'b'), omitted('unknown.png'), renamed],
  });
  unwrap(lookedAtChange(hub.workspace, hub.clock, id, change.headCommit));
  push(change, 'second', [
    ...[omitted('same.png', 'a'), omitted('other.png', 'c'), omitted('unknown.png'), renamed],
  ]);
  const { files } = await open();
  expect(files.map(({ path, sinceLook }) => [path, sinceLook])).toEqual([
    ['same.png', 'same'],
    ['other.png', 'changed'],
    ['unknown.png', 'changed'],
    ['new.ts', 'same'],
  ]);
});

test('a forge that is down still lets an opened change be read', async () => {
  const hub = start();
  const { open } = await hub.openNew();
  hub.world.outage = 'down';
  expect(await open()).toMatchObject({ problem: 'The forge did not answer.' });
});

test('only lines of files in the change can be read around it', async () => {
  const hub = start();
  const { change, id } = await hub.openNew();
  const { files } = hub.world.repositories.get('acme/web') ?? {};
  files?.set(`${change.headCommit}:src/total.ts`, 'one\ntwo\nthree\n');
  files?.set(`${change.headCommit}:.env`, 'SECRET');
  const read = (path: string, start: number, end: number) =>
    readLines(hub.workspace, hub.openForge, id, { commit: change.headCommit, path, start, end });
  expect(await read('src/total.ts', 2, 9)).toEqual({
    ok: true,
    value: { lines: ['two', 'three'], total: 3 },
  });
  expect((await read('.env', 1, 2)).ok).toBe(false);
  expect((await read('src/total.ts', 1, 9_000)).ok).toBe(false);
});

test('comments follow their lines after new commits, or are marked outdated', async () => {
  const hub = start();
  const { change, id, open } = await hub.openNew();
  const add = (place: Place, text: string) =>
    unwrap(addRemark(hub.workspace, hub.clock, id, { commit: change.headCommit, place, text }));
  add(lines(3), 'Follows');
  const changing = add(lines(2), 'Is outdated');
  add({ kind: 'change' }, 'Stays');
  expect(
    addRemark(hub.workspace, hub.clock, id, {
      commit: change.headCommit,
      place: lines(90),
      text: 'x',
    }).ok,
  ).toBe(false);

  const patch = patchWithLineAbove.replace('item.price', 'item.cost');
  push(change, 'second', [worldFile('src/total.ts', patch)]);
  const { remarks } = await open();
  expect(remarks.map(({ text, place, outdated }) => [text, place, outdated])).toEqual([
    ['Follows', lines(4), false],
    ['Is outdated', lines(2), true],
    ['Stays', { kind: 'change' }, false],
  ]);
  const pending = unwrap(readPendingReview(hub.workspace, id));
  expect(pending.comments.map(({ body }) => body)).toEqual(['Follows', 'Stays']);
  expect(pending.outdated).toEqual([changing.id]);

  const place: Place = { kind: 'file', path: 'src/total.ts' };
  expect(changeRemark(hub.workspace, id, changing.id, { place })).toMatchObject({
    value: { place, outdated: false },
  });
  // When the lines come back, so does the place of a comment that was left outdated.
  expect(unwrap(readPendingReview(hub.workspace, id)).comments).toHaveLength(3);
});

test('findings are decided, edited and undone, and only accepted ones are pending', async () => {
  const hub = start();
  const { change, id } = await hub.openNew();
  const { added } = unwrap(
    addFindings(hub.workspace, hub.clock, id, change.headCommit, [
      finding({ severity: 'not_blocking', text: 'Name this better.' }),
      finding({ place: lines(3), severity: 'nit', text: 'Extra space.' }),
      finding({ place: lines(500), text: 'Not on a line of the diff.' }),
      finding({ place: { kind: 'file', path: 'nope.ts' }, text: 'In no file.' }),
    ]),
  );
  const [first, second] = added;
  if (!first || !second) throw new Error('No findings');
  expect(added.map(({ place }) => place.kind)).toEqual(['lines', 'lines', 'file', 'change']);

  const decide = (remarkId: string, change: Parameters<typeof changeRemark>[3]) =>
    unwrap(changeRemark(hub.workspace, id, remarkId, change));
  decide(first.id, { decision: 'accepted' });
  decide(second.id, { decision: 'accepted' });
  decide(second.id, { decision: 'dismissed' });
  expect(decide(first.id, { text: 'Rename this.' }).originalText).toBe('Name this better.');
  expect(unwrap(readPendingReview(hub.workspace, id))).toMatchObject({
    comments: [{ remarkId: first.id, body: '[not blocking]\n\n\nRename this.' }],
    counts: { accepted: 1, dismissed: 1, undecided: 2 },
  });
  decide(first.id, { decision: 'undecided' });
  expect(unwrap(readPendingReview(hub.workspace, id)).comments).toEqual([]);
  expect(removeRemark(hub.workspace, id, first.id).ok).toBe(false);
});

test('a dismissed finding returns only when its code changed', async () => {
  const hub = start();
  const { change, id, open } = await hub.openNew();
  const review = () =>
    unwrap(addFindings(hub.workspace, hub.clock, id, change.headCommit, [finding()]));
  const [dismissed] = review().added;
  unwrap(changeRemark(hub.workspace, id, dismissed?.id ?? '', { decision: 'dismissed' }));
  expect(review()).toMatchObject({ added: [], dismissed: 1 });

  const patch = samplePatch.replace('item.price', 'item.cost');
  push(change, 'second', [worldFile('src/total.ts', patch)]);
  await open();
  expect(review().added).toHaveLength(1);
});

test('a review is posted as shown, on its lines, and is logged without its text', async () => {
  const hub = start();
  const { change, id, open } = await hub.openNew();
  unwrap(
    addRemark(hub.workspace, hub.clock, id, {
      commit: change.headCommit,
      place: lines(1, 3),
      text: 'My private words',
    }),
  );
  const submission = unwrap(await submitShown(hub, id, { verdict: 'approve', summary: 'Nice.' }));
  expect(submission).toMatchObject({
    state: 'posted',
    unfinished: false,
    comments: [{ state: 'posted', body: 'My private words' }],
  });
  expect(publishedBy(hub.world, change)).toEqual({
    notes: [
      { body: 'My private words', place: lines(1, 3) },
      { body: 'Nice.', place: { kind: 'change' } },
    ],
    verdicts: ['approve'],
  });
  const { entries } = hub.workspace.audit.page({ size: 2 });
  const subject = 'acme/web #1 on GitHub: 1 comment, summary, approval';
  expect(entries.map(({ action, subject }) => [action, subject])).toEqual([
    ['review_posted', subject],
    ['review_sending', subject],
  ]);
  expect((await open()).change.drafts).toBe(0);
  expect(await submitShown(hub, id)).toMatchObject({ problem: { code: 'invalid' } });
});

test('nothing is posted unless the list is exactly what is saved', async () => {
  const hub = start();
  const { change, id } = await hub.openNew();
  const commit = change.headCommit;
  const remark = unwrap(
    addRemark(hub.workspace, hub.clock, id, { commit, place: lines(2), text: 'One' }),
  );
  const { comments } = unwrap(readPendingReview(hub.workspace, id));
  const submit = (list: typeof comments, summary = '') =>
    hub.submitter.submit(hub.workspace, id, {
      commit,
      comments: list,
      verdict: 'comment',
      summary,
    });
  const [shown] = comments;
  if (!shown) throw new Error('Nothing is pending');
  const others = [
    [],
    [{ ...shown, body: 'Two' }],
    [{ ...shown, place: lines(3) }],
    [shown, shown],
    [{ ...shown, remarkId: 'x' }],
  ];
  for (const list of others) {
    expect(await submit(list, 'Hello')).toMatchObject({ problem: { code: 'conflict' } });
  }
  unwrap(changeRemark(hub.workspace, id, remark.id, { text: 'Edited on the phone' }));
  expect(await submit(comments)).toMatchObject({ problem: { code: 'conflict' } });
  expect(publishedBy(hub.world, change).notes).toEqual([]);
});

test('posting stops when the code changed or the change was closed', async () => {
  const hub = start();
  const { change, id } = await hub.openNew();
  push(change, 'second');
  expect(await submitShown(hub, id, { verdict: 'approve' })).toMatchObject({
    problem: { code: 'conflict', message: expect.stringContaining('The code changed') },
  });
  change.headCommit = commitId('head', 1);
  change.open = false;
  expect((await submitShown(hub, id, { verdict: 'approve' })).ok).toBe(false);
  expect(change.reviews).toEqual([]);
});

test('a finding that someone raised meanwhile is skipped and listed', async () => {
  const hub = start();
  const { change, id } = await hub.openNew();
  addNote(change, { place: lines(3) });
  unwrap(await openChange(hub.workspace, hub.services, id, { saved: false }));
  const { added } = unwrap(
    addFindings(hub.workspace, hub.clock, id, change.headCommit, [
      finding({ text: 'Raised by both' }),
      finding({ place: lines(3), text: 'The user knew of the comment here' }),
    ]),
  );
  for (const remark of added) {
    unwrap(changeRemark(hub.workspace, id, remark.id, { decision: 'accepted' }));
  }
  const mine = { commit: change.headCommit, place: lines(2), text: 'My own' };
  unwrap(addRemark(hub.workspace, hub.clock, id, mine));
  addNote(change, { place: lines(1, 2), author: 'ana', body: 'Empty lists?' });

  const submission = unwrap(await submitShown(hub, id));
  expect(submission.skipped).toMatchObject([{ remarkId: added[0]?.id, commentAuthor: 'ana' }]);
  expect(publishedBy(hub.world, change).notes.map(({ body }) => body)).toEqual([
    'The user knew of the comment here',
    'My own',
  ]);
  // A skipped finding leaves the pending list so retrying does not silently post it.
  expect(unwrap(readPendingReview(hub.workspace, id)).comments).toEqual([]);
  expect(await submitShown(hub, id)).toMatchObject({ ok: false, problem: { code: 'invalid' } });
  // Only if the user explicitly accepts it again after seeing the other comment is it posted.
  unwrap(changeRemark(hub.workspace, id, added[0]?.id ?? '', { decision: 'accepted' }));
  unwrap(await submitShown(hub, id));
  expect(publishedBy(hub.world, change).notes).toHaveLength(3);
});

test('when every finding is skipped, retrying submit does not post them', async () => {
  const hub = start();
  const { change, id } = await hub.openNew();
  const { added } = unwrap(
    addFindings(hub.workspace, hub.clock, id, change.headCommit, [
      finding({ text: 'Already raised' }),
    ]),
  );
  const [first] = added;
  if (!first) throw new Error('No finding');
  unwrap(changeRemark(hub.workspace, id, first.id, { decision: 'accepted' }));
  const shown = unwrap(readPendingReview(hub.workspace, id));
  addNote(change, { place: lines(2), author: 'ana', body: 'Watch out for empty lists.' });

  const submission = unwrap(
    await hub.submitter.submit(hub.workspace, id, {
      commit: shown.commit,
      comments: shown.comments,
      verdict: 'comment',
      summary: '',
    }),
  );
  expect(submission).toMatchObject({
    state: 'not_posted',
    unfinished: false,
    skipped: [{ remarkId: first.id, commentAuthor: 'ana' }],
  });
  expect(publishedBy(hub.world, change).notes).toEqual([]);

  // Retrying with the list the page had shown or re-reading pending review posts nothing.
  const retryOld = await hub.submitter.submit(hub.workspace, id, {
    commit: shown.commit,
    comments: shown.comments,
    verdict: 'comment',
    summary: '',
  });
  expect(retryOld).toMatchObject({ ok: false, problem: { code: 'conflict' } });
  expect(unwrap(readPendingReview(hub.workspace, id))).toMatchObject({
    comments: [],
    counts: { accepted: 0, undecided: 1 },
  });
  expect(await submitShown(hub, id)).toMatchObject({ ok: false, problem: { code: 'invalid' } });
  expect(publishedBy(hub.world, change).notes).toEqual([]);
});

test.each([true, false])(
  'when the answer is lost (carried out: %p), continuing posts everything once',
  async (carriedOut) => {
    const hub = start();
    const { change, id, open } = await hub.openNew();
    const commit = change.headCommit;
    const remark = unwrap(
      addRemark(hub.workspace, hub.clock, id, { commit, place: lines(2), text: 'One' }),
    );
    hub.world.loseAnswer = { step: hub.world.steps + 1, carriedOut };
    const submission = unwrap(await submitShown(hub, id));
    expect(submission).toMatchObject({ state: 'interrupted', unfinished: true });

    expect(changeRemark(hub.workspace, id, remark.id, { text: 'Two' }).ok).toBe(false);
    const again = await submitShown(hub, id);
    expect(again).toMatchObject({ problem: { code: 'conflict' } });
    const another = { commit, place: lines(3), text: 'Written meanwhile' };
    expect(addRemark(hub.workspace, hub.clock, id, another).ok).toBe(true);

    const resume = () =>
      hub.submitter.resume(hub.workspace, id, submission.id, { isStopping: false });
    expect(unwrap(await resume())).toMatchObject({ state: 'posted', unfinished: false });
    expect(unwrap(await resume()).state).toBe('posted');
    expect(publishedBy(hub.world, change).notes.map(({ body }) => body)).toEqual(['One']);
    expect((await open()).change.drafts).toBe(1);
  },
);

test('a hub that dies while posting shows it as interrupted and can continue', async () => {
  // The review arrives, but this process never learns of it.
  let isDying = true;
  const hub = start((forge) => ({
    ...forge,
    async postReview(...args) {
      const result = await forge.postReview(...args);
      return isDying ? new Promise(() => undefined) : result;
    },
  }));
  const { change, id, open } = await hub.openNew();
  void submitShown(hub, id, { summary: 'Fine.' });
  await Bun.sleep(5);
  hub.submitter.settle(hub.workspace, id);
  expect((await open()).submission?.state).toBe('sending');
  expect(await submitShown(hub, id, { summary: 'Fine.' })).toMatchObject({ ok: false });

  isDying = false;
  const restarted = createReviewSubmitter(hub.services);
  restarted.settle(hub.workspace, id);
  const { submission } = await open();
  expect(submission).toMatchObject({ state: 'interrupted', unfinished: true });
  const options = { isStopping: false };
  const after = await restarted.resume(hub.workspace, id, submission?.id ?? '', options);
  expect(unwrap(after).state).toBe('posted');
  expect(publishedBy(hub.world, change).notes).toHaveLength(1);
});

test('stopping gives unsent comments back, and new code stops it by itself', async () => {
  for (const isStopping of [true, false]) {
    const hub = start();
    const { change, id } = await hub.openNew();
    const remark = { commit: change.headCommit, place: lines(2), text: 'One' };
    unwrap(addRemark(hub.workspace, hub.clock, id, remark));
    hub.world.loseAnswer = { step: hub.world.steps + 1, carriedOut: false };
    const { id: submissionId } = unwrap(await submitShown(hub, id));
    if (!isStopping) push(change, 'second');
    const stopped = await hub.submitter.resume(hub.workspace, id, submissionId, { isStopping });
    expect(unwrap(stopped)).toMatchObject({ state: 'not_posted', unfinished: false });
    expect(publishedBy(hub.world, change).notes).toEqual([]);
    expect(unwrap(readPendingReview(hub.workspace, id)).comments).toHaveLength(1);
  }
});

test('a connection stays while a review of only a summary is unfinished', async () => {
  const hub = start();
  const { id } = await hub.openNew();
  hub.world.loseAnswer = { step: hub.world.steps + 1, carriedOut: false };
  const submission = unwrap(await submitShown(hub, id, { summary: 'Fine.' }));
  expect(submission.unfinished).toBe(true);
  expect(removeConnection(hub.workspace, hub.connection.id).ok).toBe(false);
  unwrap(await hub.submitter.resume(hub.workspace, id, submission.id, { isStopping: true }));
  expect(removeConnection(hub.workspace, hub.connection.id).ok).toBe(true);
});

test('comments the forge refuses stay pending, with the reason', async () => {
  const hub = start((forge) => ({
    ...forge,
    postReview: async (_ref, { comments }) => ({
      outcome: 'not_posted',
      comments: Object.fromEntries(
        comments.map(({ id }) => [id, { state: 'refused', reason: 'Too long.' }]),
      ),
      problem: { kind: 'refused', message: 'The forge refused some comments.' },
    }),
  }));
  const { change, id } = await hub.openNew();
  const remark = { commit: change.headCommit, place: lines(2), text: 'One' };
  unwrap(addRemark(hub.workspace, hub.clock, id, remark));
  expect(unwrap(await submitShown(hub, id))).toMatchObject({
    state: 'not_posted',
    unfinished: false,
    comments: [{ state: 'refused', reason: 'Too long.' }],
  });
  expect(unwrap(readPendingReview(hub.workspace, id)).comments).toHaveLength(1);
});

test('closed changes are forgotten after a while, but never the comments not posted', async () => {
  const hub = start();
  const kept = await hub.openNew();
  const gone = await hub.openNew();
  const remark = { commit: kept.change.headCommit, place: lines(2), text: 'One' };
  unwrap(addRemark(hub.workspace, hub.clock, kept.id, remark));
  kept.change.open = false;
  gone.change.open = false;
  hub.clock.advance(minute);
  await hub.list();
  expect(hub.workspace.diffs.listFor(gone.id)).toEqual([]);
  expect(hub.workspace.changes.find(gone.id)).toBeDefined();
  hub.clock.advance(60 * 24 * 60 * minute);
  await hub.list();
  expect(hub.workspace.changes.list().map(({ id }) => id)).toEqual([kept.id]);

  expect(removeConnection(hub.workspace, hub.connection.id).ok).toBe(false);
  const [unsent] = hub.workspace.remarks.listFor(kept.id);
  unwrap(removeRemark(hub.workspace, kept.id, unsent?.id ?? ''));
  unwrap(removeConnection(hub.workspace, hub.connection.id));
  expect(hub.workspace.changes.list()).toEqual([]);
});

test('a project is added once, with the name and branch its forge gives', async () => {
  const hub = start();
  expect(await hub.addProject('Acme/Web')).toMatchObject({
    repository: 'acme/web',
    baseBranch: 'main',
  });
  const wanted = { connectionId: hub.connection.id, repository: 'acme/web' };
  expect(await addProject(hub.workspace, hub.openForge, wanted)).toMatchObject({
    problem: { code: 'conflict' },
  });
  const missing = { ...wanted, repository: 'acme/none' };
  expect(await addProject(hub.workspace, hub.openForge, missing)).toMatchObject({
    problem: { code: 'not_found' },
  });
  expect(removeConnection(hub.workspace, hub.connection.id).ok).toBe(false);
});

const laptop = { agentId: null, name: 'Laptop' };

test('a terminal finds what is to be fixed by its remote and branch, and is never guessed for', async () => {
  const hub = start();
  const { id, change } = await hub.openNew({ sourceBranch: 'fix/total' });
  unwrap(addFindings(hub.workspace, hub.clock, id, change.headCommit, [finding()]));
  const read = (wanted: Parameters<typeof readFindingsToFix>[2]) =>
    readFindingsToFix(hub.workspace, laptop, wanted);
  const host = new URL(hub.workspace.changes.list()[0]?.listed.url ?? '').hostname;
  const branch = 'fix/total';
  for (const repository of [
    `git@${host}:Acme/web.git`,
    `https://me:pw@${host}/acme/web`,
    'acme/web',
    'acme/web.git',
  ]) {
    expect(unwrap(read({ repository, branch })).findings).toHaveLength(1);
  }
  expect(read({ repository: 'git@elsewhere.example:acme/web.git', branch }).ok).toBe(false);
  expect(read({ repository: 'acme/web', branch: 'other' }).ok).toBe(false);
  expect(read({ branch })).toMatchObject({ problem: { code: 'invalid' } });
  expect(read({})).toMatchObject({ problem: { code: 'invalid' } });

  const second = await hub.openNew({ sourceBranch: branch, targetBranch: 'next' });
  const several = read({ repository: 'acme/web', branch });
  expect(several).toMatchObject({ problem: { code: 'conflict' } });
  expect(JSON.stringify(several)).toContain(second.id);
  expect(unwrap(read({ changeId: id })).change.id).toBe(id);
});

test('a fix that is claimed waits for the user, who closes the finding or sends it back', async () => {
  const hub = start();
  const { id, change } = await hub.openNew();
  const saved = addFindings(hub.workspace, hub.clock, id, change.headCommit, [
    finding(),
    finding({ text: 'Another one.' }),
  ]);
  const [first, second] = unwrap(saved).added.map((each) => each.id);
  if (!first || !second) throw new Error('Not saved');
  const claim = (findingId: string, note = 'Checks for it now.') =>
    claimFixed(hub.workspace, hub.clock, laptop, { findingId, note });
  const edit = (findingId: string, wanted: Parameters<typeof changeRemark>[3]) =>
    changeRemark(hub.workspace, id, findingId, wanted);
  const toFix = () =>
    unwrap(readFindingsToFix(hub.workspace, laptop, { changeId: id })).findings.map(
      (each) => [each.id, each.fix?.state] as const,
    );

  expect(edit(first, { fix: 'accepted' })).toMatchObject({ ok: false });
  unwrap(claim(first));
  expect(toFix()).toEqual([
    [second, undefined],
    [first, 'to_check'],
  ]);
  expect(unwrap(edit(first, { fix: 'rejected' })).fix).toMatchObject({ state: 'rejected' });
  unwrap(claim(first, 'Now really.'));

  // Accepted for posting before it was fixed: closing it means that it isn't posted.
  unwrap(edit(first, { decision: 'accepted' }));
  expect(unwrap(edit(first, { fix: 'accepted' }))).toMatchObject({
    ...{ decision: 'fixed', fix: { state: 'accepted', by: 'Laptop', note: 'Now really.' } },
  });
  expect(unwrap(readPendingReview(hub.workspace, id)).comments).toEqual([]);
  expect(toFix()).toEqual([[second, undefined]]);
  expect(claim(first)).toMatchObject({ problem: { code: 'conflict' } });
  expect(unwrap(edit(first, { decision: 'undecided' })).fix).toMatchObject({ state: 'to_check' });

  unwrap(edit(second, { decision: 'dismissed' }));
  expect(claim(second)).toMatchObject({ problem: { code: 'conflict' } });
  const own = { commit: change.headCommit, place: lines(2), text: 'Mine' };
  const comment = unwrap(addRemark(hub.workspace, hub.clock, id, own));
  expect(claim(comment.id)).toMatchObject({ problem: { code: 'not_found' } });
});

test('a claimed fix stays with its finding through new commits and another review', async () => {
  const hub = start();
  const { id, change, open } = await hub.openNew();
  const review = () =>
    unwrap(addFindings(hub.workspace, hub.clock, id, change.headCommit, [finding()]));
  const [first] = review().added;
  const claimed = { findingId: first?.id ?? '', note: 'Done.' };
  unwrap(claimFixed(hub.workspace, hub.clock, laptop, claimed));

  push(change, 'second', [worldFile('src/total.ts', patchWithLineAbove)]);
  const moved = await open();
  expect(moved.remarks).toMatchObject([{ place: lines(3), fix: { state: 'to_check' } }]);

  const rewritten = samplePatch.replace(/^([+ ])(.*)$/gm, '$1$2 // new');
  push(change, 'third', [worldFile('src/total.ts', rewritten)]);
  const gone = await open();
  expect(gone.remarks).toMatchObject([{ outdated: true, fix: { note: 'Done.' } }]);
  // The same words about the new code are a new finding, which nobody has fixed.
  expect(review().added).toMatchObject([{ fix: null }]);
  expect((await open()).remarks.map(({ fix }) => fix?.state)).toEqual(['to_check', undefined]);
});

test('an agent of the hub gets the change it works on, and marks nothing in another', async () => {
  const hub = start();
  const { id, change } = await hub.openNew({ sourceBranch: 'fix/total' });
  const other = await hub.openNew();
  const add = (changeId: string, commit: string) =>
    unwrap(addFindings(hub.workspace, hub.clock, changeId, commit, [finding()])).added[0]?.id ?? '';
  const [mine, theirs] = [add(id, change.headCommit), add(other.id, other.change.headCommit)];
  const agent = { id: 'a', repository: 'acme/web' } as StoredAgent;
  const asker = { agentId: 'a', name: 'Agent Fix' };
  const read = () => readFindingsToFix(hub.workspace, asker, {});

  const worktree = { branch: 'fix/total' } as StoredAgent['worktree'];
  hub.workspace.agents.save({ ...agent, source: { kind: 'project', projectId: 'web' }, worktree });
  expect(unwrap(read()).change.id).toBe(id);
  const source: StoredAgent['source'] = { kind: 'findings', changeId: id, remarkIds: [mine] };
  const ownBranch = { branch: 'eng/fix' } as StoredAgent['worktree'];
  hub.workspace.agents.save({ ...agent, source, worktree: ownBranch });
  expect(unwrap(read()).change.id).toBe(id);
  const claim = (findingId: string) =>
    claimFixed(hub.workspace, hub.clock, asker, { findingId, note: 'Done.' });
  expect(claim(theirs)).toMatchObject({ problem: { code: 'invalid' } });
  expect(unwrap(claim(mine)).fix.by).toBe('Agent Fix');

  hub.workspace.agents.save({
    ...agent,
    source: { kind: 'project', projectId: 'web' },
    worktree: null,
  });
  expect(read()).toMatchObject({ problem: { code: 'invalid' } });
});

test('a finding opens again when a review finds it after its fix was accepted', async () => {
  const hub = start();
  const { id, change, open } = await hub.openNew();
  const onChange = finding({ place: { kind: 'change' }, text: 'There are no tests.' });
  const review = (...found: NewFinding[]) =>
    unwrap(addFindings(hub.workspace, hub.clock, id, change.headCommit, found));
  const edit = (each: string, wanted: Parameters<typeof changeRemark>[3]) =>
    unwrap(changeRemark(hub.workspace, id, each, wanted));
  const close = (findingId: string) => {
    unwrap(claimFixed(hub.workspace, hub.clock, laptop, { findingId, note: 'Done.' }));
    expect(edit(findingId, { fix: 'accepted' }).decision).toBe('fixed');
  };
  const again = { decision: 'undecided', fix: { state: 'found_again', note: 'Done.' } };
  const read = () => hub.workspace.remarks.listFor(id).map(toRemark);

  const [line, whole] = review(finding(), onChange).added.map((each) => each.id);
  if (!line || !whole) throw new Error('Not saved');
  edit(line, { text: 'My words' });
  close(line);
  close(whole);
  // The same code, and twice in one review.
  expect(review(finding(), finding(), onChange)).toEqual({ added: [], dismissed: 0, known: 3 });
  expect(read()).toMatchObject([
    { ...again, id: line, text: 'My words' },
    { ...again, id: whole },
  ]);
  const toFix = readFindingsToFix(hub.workspace, laptop, { changeId: id });
  expect(unwrap(toFix).findings).toHaveLength(2);

  // The fix changed the lines, and the same problem is on other ones.
  close(line);
  close(whole);
  const rewritten = samplePatch.replace(/^([+ ])(.*)$/gm, '$1$2 // new');
  push(change, 'second', [worldFile('src/total.ts', rewritten)]);
  expect((await open()).remarks[0]).toMatchObject({ outdated: true, decision: 'fixed' });
  expect(review(finding({ place: lines(3), explanation: 'Still.' }), onChange).known).toBe(2);
  expect(read()).toMatchObject([
    { ...again, id: line, place: lines(3), outdated: false, explanation: 'Still.' },
    { ...again, id: whole },
  ]);

  // Dismissing it still keeps it away, and another file has a problem of its own.
  close(line);
  edit(whole, { decision: 'dismissed' });
  const inDocs = finding({ place: { kind: 'file', path: 'docs/a.md' } });
  push(change, 'third', [...change.files, worldFile('docs/a.md', '@@ -0,0 +1 @@\n+Total')]);
  await open();
  const last = review(onChange, inDocs);
  expect(last).toMatchObject({ dismissed: 1, known: 0, added: [{ fix: null }] });
});
