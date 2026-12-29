import { expect, test } from 'bun:test';
import type { LiveEvent } from '@eng/contracts';
import {
  addWorldChange,
  createFakeClock,
  createFakeForge,
  createFakeMachines,
  createFakeReviewEngine,
  createFakeReviewTools,
  createFakeTicketReader,
  createFakeWorkspaceContexts,
  createForgeWorld,
  fakeFingerprint,
  requestReview,
} from '@eng/testing';
import { changeDefaultRule, defaultRule } from '../library/default-rules';
import {
  createItem,
  removeItem,
  saveItemFile,
  sharedLibrary,
  workspaceLibrary,
} from '../library/items';
import { projectLibrary, switchInProject } from '../library/project-library';
import { currentLibrary } from '../library/sync';
import { addMachine } from '../machines/machines';
import type { WorkspaceContext } from '../ports/workspace-context';
import { createAiReviewRunner } from './ai-reviews';
import { toChange } from './change-state';
import { openChange } from './open-change';
import { addProject, removeProject } from './projects';
import { changeRemark } from './remarks';
import {
  findReviewTools,
  listReviewModels,
  readReviewSettings,
  saveReviewSettings,
  whyNotHere,
} from './review-tools';
import { findTicketKey } from './ticket-key';

test('findTicketKey matches configured Jira keys in title, branch, or description without partial matches', () => {
  expect(findTicketKey(['WEB', 'API'], { title: 'Fix web-42 timeout', sourceBranch: 'main' })).toBe(
    'WEB-42',
  );
  expect(
    findTicketKey(['WEB'], { title: 'Ignore AWEB-99', sourceBranch: 'feat/WEB-108-retry' }),
  ).toBe('WEB-108');
  expect(
    findTicketKey(['API'], {
      title: 'Refactor',
      sourceBranch: 'cleanup',
      description: 'Closes API-7',
    }),
  ).toBe('API-7');
  expect(findTicketKey(['WEB'], { title: 'No ticket here', sourceBranch: 'main' })).toBeNull();
  expect(findTicketKey([], { title: 'WEB-42', sourceBranch: 'WEB-42' })).toBeNull();
});

test('the default review rules hold until the workspace has its own copy of them', () => {
  const clock = createFakeClock();
  const contexts = createFakeWorkspaceContexts(clock);
  const workspace = contexts.create('acme');
  const shared = sharedLibrary(contexts.create('shared').library);
  createItem(workspaceLibrary(workspace), clock, {
    kind: 'rule',
    name: 'style',
    description: 'Prefer plain functions.',
  });
  const rules = defaultRule(workspace, shared, null, 'review');
  expect(rules).toContain('Never repeat, rephrase or build on existing comments.');

  const own = changeDefaultRule(workspace, clock, 'review');
  expect(own.ok && own.value.files[0]?.text).toBe(rules);
  expect(defaultRule(workspace, shared, null, 'review')).toBeNull();
  expect(changeDefaultRule(workspace, clock, 'review').ok).toBe(false);
});

async function setupWorkspace({ others = 0 } = {}) {
  const clock = createFakeClock();
  const contexts = createFakeWorkspaceContexts(clock);
  const workspace = contexts.create('acme');
  const shared = sharedLibrary(contexts.create('shared').library);
  const world = createForgeWorld();
  const listed = addWorldChange(world, {
    number: 12,
    repository: 'acme/web',
    title: 'WEB-42 Retry refunds',
    sourceBranch: 'fix/WEB-42',
  });
  requestReview(listed, 'sam', '2026-01-03T09:00:00.000Z');
  const forge = createFakeForge(world);
  const openForge = () => forge;

  workspace.connections.add({
    id: 'c1',
    service: 'github',
    label: 'GitHub',
    address: null,
    email: null,
    lastCheck: null,
  });
  workspace.secrets.save('c1', 'tok');
  const proj = await addProject(workspace, openForge, {
    connectionId: 'c1',
    repository: 'acme/web',
  });
  if (!proj.ok) throw new Error(proj.problem.message);

  const { machines, device } = createFakeMachines(['laptop']);
  const library = {
    machines,
    clock,
    shared,
    isOnline: () => true,
    currentLibrary: (ws: typeof workspace, project: string | null) =>
      currentLibrary(ws, shared, project),
  };
  const addedMachine = await addMachine(
    workspace,
    { ...library, isClaudeTaken: () => false },
    { device: 'laptop', login: { user: 'sam', fingerprint: fakeFingerprint('laptop') } },
  );
  if (!addedMachine.ok) throw new Error(addedMachine.problem.message);

  // Set checkout & Jira keys on project.
  workspace.projects.save({
    ...proj.value,
    jiraKeys: ['WEB'],
    checkouts: { [addedMachine.value.id]: '/home/sam/web' },
  });

  // Store the listed change.
  const changeId = 'ch-1';
  workspace.changes.save({
    id: changeId,
    connectionId: 'c1',
    listed: {
      repository: 'acme/web',
      number: 12,
      title: 'WEB-42 Retry refunds',
      author: 'ana',
      url: 'https://github.com/acme/web/pull/12',
      createdAt: listed.createdAt,
      updatedAt: listed.updatedAt,
      draft: false,
      sourceBranch: 'fix/WEB-42',
      targetBranch: 'main',
      headCommit: listed.headCommit,
      fromFork: false,
      size: { files: 1, additions: 2, deletions: 1 },
      checks: 'passed',
      conflicts: false,
      changesRequested: [],
      approvals: { by: [], enough: true },
      mine: false,
      request: { at: '2026-01-03T09:00:00.000Z', groups: [] },
      reviewed: null,
    },
    hidden: null,
    looked: null,
    reviewedCommit: null,
  });

  for (let index = 0; index < others; index += 1) {
    const change = workspace.changes.find(changeId);
    if (!change) throw new Error('It was just saved');
    const number = 20 + index;
    const { headCommit } = addWorldChange(world, { number, repository: 'acme/web' });
    const listed = { ...change.listed, number, headCommit };
    workspace.changes.save({ ...change, id: `other-${index}`, listed });
  }

  const events: LiveEvent[] = [];
  const fakeEngine = createFakeReviewEngine();
  const fakeTickets = createFakeTicketReader([
    {
      key: 'WEB-42',
      title: 'Idempotent refund retries',
      description: 'Never double-charge on timeout.',
      comments: [],
    },
  ]);

  const runner = createAiReviewRunner({
    engine: fakeEngine.engine,
    library,
    openForge,
    ticketReader: fakeTickets.reader,
    publish: (_ws, event) => events.push(event),
    onError(error) {
      throw error;
    },
  });

  return {
    clock,
    workspace,
    machineId: addedMachine.value.id,
    changeId,
    device,
    events,
    fakeEngine,
    fakeTickets,
    runner,
    openForge,
    shared,
  };
}

const withClaude = (machineId: string) =>
  ({ machineId, tool: 'claude', model: null, effort: null }) as const;

test('runs an AI review, syncs library, passes linked ticket, saves findings, and suppresses dismissed findings on re-review', async () => {
  const { workspace, machineId, changeId, device, events, fakeEngine, runner, openForge, clock } =
    await setupWorkspace();
  fakeEngine.setReview({
    steps: ['Reading src/total.ts'],
    output: {
      summary: 'Found one issue.',
      verdict: 'request_changes',
      findings: [
        {
          severity: 'critical',
          place: { kind: 'lines', path: 'src/total.ts', side: 'new', start: 2, end: 2 },
          text: 'Total can overflow.',
          explanation: 'No bounds check.',
          evidence: 'Line 2 adds values.',
          suggestion: null,
          possibleDuplicateOf: null,
        },
      ],
    },
  });

  const started = await runner.start(workspace, changeId, withClaude(machineId));
  expect(started.ok).toBe(true);
  await runner.whenIdle();

  // Library was synced to the machine (SK-3).
  const projectId = workspace.projects.list()[0]?.id;
  const place = `.local/share/eng-system/acme/library-${projectId}`;
  expect(device('laptop').files.has(`${place}/rules.md`)).toBe(true);
  expect(fakeEngine.reviewRequests[0]?.library.folder).toBe(place);
  // Linked Jira ticket was passed (RV-3).
  expect(fakeEngine.reviewRequests[0]?.ticket?.key).toBe('WEB-42');
  // Live events emitted for progress and finish.
  expect(events.some((e) => e.type === 'ai_review' && e.review.state === 'finished')).toBe(true);

  const opened = await openChange(workspace, { openForge, clock }, changeId, { saved: true });
  expect(opened.ok).toBe(true);
  if (!opened.ok) return;
  expect(opened.value.aiReview?.state).toBe('finished');
  expect(opened.value.aiReview?.ticketCoverage?.ticketKey).toBe('WEB-42');
  expect(opened.value.remarks).toHaveLength(1);

  // Dismiss the finding, then re-run the AI review -> suppressed (RV-5)!
  const finding = opened.value.remarks[0];
  expect(finding).toBeDefined();
  if (!finding) return;
  changeRemark(workspace, changeId, finding.id, { decision: 'dismissed' });

  const second = await runner.start(workspace, changeId, withClaude(machineId));
  expect(second.ok).toBe(true);
  await runner.whenIdle();
  const after = workspace.aiReviews.listFor(changeId).at(-1);
  expect(after?.findingsAdded).toBe(0);
  expect(after?.findingsSuppressed).toBe(1);
  expect(workspace.remarks.listFor(changeId)).toHaveLength(1);
});

test('marks running reviews interrupted after hub restart recovery', async () => {
  const { workspace, machineId, changeId, fakeEngine, runner } = await setupWorkspace();
  fakeEngine.setReview({ hold: true });
  const started = await runner.start(workspace, changeId, withClaude(machineId));
  expect(started.ok).toBe(true);

  // Simulate a fresh runner instance after hub restart (no in-memory active runs).
  const restarted = createAiReviewRunner({
    engine: fakeEngine.engine,
    library: {
      machines: createFakeMachines(['laptop']).machines,
      clock: createFakeClock(),
      shared: sharedLibrary(workspace.library),
      isOnline: () => true,
      currentLibrary: () => '',
    },
    openForge: () => createFakeForge(createForgeWorld()),
    onError() {},
  });
  restarted.settle(workspace);

  const stored = workspace.aiReviews.listFor(changeId).at(-1);
  expect(stored?.state).toBe('interrupted');
  expect(stored?.problem).toContain('restarted');
  expect(fakeEngine.cleanedUp).toEqual([stored?.id ?? '']);
  expect(workspace.audit.page({ size: 5 }).entries[0]?.action).toBe('ai_review_interrupted');

  fakeEngine.release();
  await runner.whenIdle();
});

test('streams follow-up answers and records errors when session is unavailable', async () => {
  const { workspace, machineId, changeId, fakeEngine, runner, events } = await setupWorkspace();
  fakeEngine.setFollowUp({ chunks: ['First part, ', 'second part.'], hold: true });
  const started = await runner.start(workspace, changeId, withClaude(machineId));
  expect(started.ok).toBe(true);
  await runner.whenIdle();
  const reviewId = started.ok ? started.value.id : '';

  const asked = await runner.askFollowUp(workspace, changeId, {
    reviewId,
    place: { kind: 'lines', path: 'src/total.ts', side: 'new', start: 2, end: 2 },
    question: 'Why does this matter?',
  });
  expect(asked.ok).toBe(true);
  await Bun.sleep(200);
  expect(workspace.followUps.listFor(changeId)[0]?.streaming).toBe('First part, second part.');
  fakeEngine.release();
  await runner.whenIdle();

  const thread = workspace.followUps.listFor(changeId)[0];
  expect(thread?.state).toBe('idle');
  expect(thread?.messages.map((m) => [m.role, m.text])).toEqual([
    ['user', 'Why does this matter?'],
    ['assistant', 'First part, second part.'],
  ]);
  expect(
    events.some((e) => e.type === 'follow_up' && e.thread.streaming === 'First part, second part.'),
  ).toBe(true);

  // Asking the same again after a failure does not repeat the question.
  const question = 'Is it safe now?';
  const more = { reviewId, threadId: thread?.id, question };
  fakeEngine.setFollowUp({ problem: { kind: 'failed', message: 'Claude stopped.' } });
  await runner.askFollowUp(workspace, changeId, more);
  await runner.whenIdle();
  fakeEngine.setFollowUp({ chunks: ['Yes.'] });
  await runner.askFollowUp(workspace, changeId, more);
  await runner.whenIdle();
  const texts = workspace.followUps.find(thread?.id ?? '')?.messages.map(({ text }) => text);
  expect(texts?.slice(2)).toEqual([question, 'Yes.']);

  fakeEngine.expireSessions();
  const retry = await runner.askFollowUp(workspace, changeId, {
    reviewId,
    threadId: thread?.id,
    question: 'One more thing?',
  });
  expect(retry.ok).toBe(true);
  await runner.whenIdle();
  const failed = workspace.followUps.find(thread?.id ?? '');
  expect(failed?.state).toBe('failed');
  expect(failed?.problem).toContain('no longer available');

  const again = await runner.askFollowUp(workspace, changeId, {
    reviewId,
    threadId: thread?.id,
    question: 'One more thing?',
  });
  expect(again.ok).toBe(false);
});

test('a review and its follow-ups use what their project changes, also when that changes later', async () => {
  const { workspace, machineId, changeId, fakeEngine, runner, clock, shared, device } =
    await setupWorkspace();
  const project = workspace.projects.list()[0];
  if (!project) throw new Error('It was just added');
  const rule = (description: string) => ({ kind: 'rule' as const, name: 'review', description });
  createItem(workspaceLibrary(workspace), clock, rule('The rules of the workspace'));
  const other = { ...project, id: 'other', repository: 'acme/other' };
  workspace.projects.save(other);
  createItem(projectLibrary(workspace, shared, other), clock, rule('The rules of another'));
  const own = createItem(projectLibrary(workspace, shared, project), clock, rule('Its own rules'));
  if (!own.ok) throw new Error(own.problem.message);

  const started = await runner.start(workspace, changeId, withClaude(machineId));
  await runner.whenIdle();
  const [review] = fakeEngine.reviewRequests;
  expect(review?.library.rules).toBe('# Rule: review\n\nIts own rules\n');
  expect(review?.reviewRules).toBeNull();

  const changed = saveItemFile(projectLibrary(workspace, shared, project), clock, own.value.id, {
    ...{ path: 'review.md', text: 'Its newer rules', basedOn: own.value.changedAt },
  });
  fakeEngine.setFollowUp({ chunks: ['Yes.'] });
  await runner.askFollowUp(workspace, changeId, {
    ...{ reviewId: started.ok ? started.value.id : '', question: 'Sure?' },
    place: { kind: 'change' },
  });
  await runner.whenIdle();
  const asked = fakeEngine.followUpRequests[0]?.library;
  expect(asked?.rules).toContain('Its newer rules');
  const sent = device('laptop').files.get(`${asked?.folder}/rules.md`);
  expect(new TextDecoder().decode(sent)).toContain('Its newer rules');

  // Without its rule and the one of the workspace, it is the default again.
  if (!changed.ok) throw new Error(changed.problem.message);
  removeItem(projectLibrary(workspace, shared, project), own.value.id, changed.value.changedAt);
  switchInProject(workspace, shared, clock, project, { kind: 'rule', name: 'review', on: false });
  await runner.start(workspace, changeId, withClaude(machineId));
  await runner.whenIdle();
  expect(fakeEngine.reviewRequests[1]?.library.rules).toBe('');
  expect(fakeEngine.reviewRequests[1]?.reviewRules).toContain('Rules for AI reviews');
});

test('a review goes on when its project is removed while it runs', async () => {
  const { workspace, machineId, changeId, fakeEngine, fakeTickets, runner } =
    await setupWorkspace();
  const id = workspace.projects.list()[0]?.id ?? '';
  const { read } = fakeTickets.reader;
  // After its rules were sent, and before the tool starts.
  fakeTickets.reader.read = async (...wanted) => {
    removeProject(workspace, id);
    return read(...wanted);
  };
  expect((await runner.start(workspace, changeId, withClaude(machineId))).ok).toBe(true);
  await runner.whenIdle();
  expect(workspace.projects.list()).toEqual([]);
  expect(workspace.aiReviews.list()).toMatchObject([{ state: 'finished' }]);
  expect(fakeEngine.reviewRequests[0]?.library.folder).toEndWith(`/library-${id}`);
  // Another one needs its project.
  expect(await runner.start(workspace, changeId, withClaude(machineId))).toMatchObject({
    ok: false,
  });
});

const states = (workspace: WorkspaceContext) =>
  workspace.aiReviews.list().map(({ state, progress }) => [state, progress]);

test('runs two reviews at a time on a machine, and one that waits can be cancelled', async () => {
  const { workspace, machineId, fakeEngine, runner } = await setupWorkspace({ others: 4 });
  fakeEngine.setReview({ hold: true, steps: ['Reading'] });
  const ids = ['other-0', 'other-1', 'other-2', 'other-3'];
  const batch = await runner.startBatch(workspace, ids, withClaude(machineId));
  expect(batch.ok && batch.value.started).toHaveLength(4);
  await Bun.sleep(20);
  const waits = ['running', 'Waiting for other AI reviews on laptop'];
  expect(states(workspace)).toEqual([['running', 'Reading'], ['running', 'Reading'], waits, waits]);

  const [, , third] = workspace.aiReviews.list();
  await runner.cancel(workspace, 'other-2', third?.id ?? '');
  fakeEngine.release();
  await runner.whenIdle();
  expect(states(workspace).map(([state]) => state)).toEqual([
    'finished',
    'finished',
    'cancelled',
    'finished',
  ]);
  expect(fakeEngine.reviewRequests.map(({ reviewId }) => reviewId)).not.toContain(third?.id);
});

test('two starts at the same moment make one review', async () => {
  const { workspace, machineId, changeId, runner } = await setupWorkspace();
  const both = await Promise.all([
    runner.start(workspace, changeId, withClaude(machineId)),
    runner.start(workspace, changeId, withClaude(machineId)),
  ]);
  expect(both.filter(({ ok }) => ok)).toHaveLength(1);
  await runner.whenIdle();
  expect(workspace.aiReviews.list()).toHaveLength(1);
});

test('findings survive when newer commits push the reviewed diff out', async () => {
  const { workspace, machineId, changeId, fakeEngine, runner } = await setupWorkspace();
  fakeEngine.setReview({
    hold: true,
    output: { findings: [{ ...aFinding, place: { kind: 'file', path: 'not/in/the/diff.ts' } }] },
  });
  await runner.start(workspace, changeId, withClaude(machineId));
  await Bun.sleep(20);
  for (const { id } of workspace.diffs.listFor(changeId)) workspace.diffs.remove(id);
  fakeEngine.release();
  await runner.whenIdle();
  expect(workspace.aiReviews.list()[0]?.state).toBe('finished');
  expect(workspace.remarks.listFor(changeId).map(({ place }) => place)).toEqual([
    { kind: 'change' },
  ]);

  // The next review hears what was already found.
  fakeEngine.setReview({});
  await runner.start(workspace, changeId, withClaude(machineId));
  await runner.whenIdle();
  expect(fakeEngine.reviewRequests[1]?.earlierFindings).toEqual([
    { place: { kind: 'change' }, text: aFinding.text },
  ]);
});

test('only the same finding stays away, and one that is still there is not saved twice', async () => {
  const { workspace, machineId, changeId, fakeEngine, runner } = await setupWorkspace();
  const onLine = (text: string, start = 2, end = start) => ({
    ...aFinding,
    text,
    place: { kind: 'lines', path: 'src/total.ts', side: 'new', start, end } as const,
  });
  const review = async (...findings: ReturnType<typeof onLine>[]) => {
    fakeEngine.setReview({ output: { findings } });
    await runner.start(workspace, changeId, withClaude(machineId));
    await runner.whenIdle();
    return workspace.aiReviews.listFor(changeId).at(-1);
  };
  const texts = () => workspace.remarks.listFor(changeId).map(({ text }) => text);

  await review(onLine('Total can overflow.'), onLine('Total is never saved.'));
  const [overflow] = workspace.remarks.listFor(changeId);
  changeRemark(workspace, changeId, overflow?.id ?? '', {
    text: 'My words',
    decision: 'dismissed',
  });

  const again = await review(
    onLine('Total can  overflow'),
    onLine('Total is never saved.'),
    onLine('Total ignores refunds.'),
    onLine('Total ignores refunds.'),
  );
  expect(texts()).toEqual(['My words', 'Total is never saved.', 'Total ignores refunds.']);
  expect(again).toMatchObject({ findingsAdded: 1, findingsSuppressed: 1, findingsKnown: 2 });
  const change = workspace.changes.find(changeId);
  expect(change && toChange(workspace, change).aiReview?.findings).toBe(3);
});

test('a follow-up on a finding goes on after a new review, and is in the audit log', async () => {
  const { workspace, machineId, changeId, fakeEngine, runner } = await setupWorkspace();
  fakeEngine.setReview({ output: { findings: [{ ...aFinding, place: { kind: 'change' } }] } });
  await runner.start(workspace, changeId, withClaude(machineId));
  await runner.whenIdle();
  const remarkId = workspace.remarks.listFor(changeId)[0]?.id ?? '';
  const ask = (question: string) =>
    runner.askFollowUp(workspace, changeId, {
      reviewId: workspace.aiReviews.listFor(changeId).at(-1)?.id ?? '',
      remarkId,
      question,
    });
  await ask('Is it certain?');
  await runner.whenIdle();
  await runner.start(workspace, changeId, withClaude(machineId));
  await runner.whenIdle();
  fakeEngine.setFollowUp({ hold: true });
  const asked = await ask('And now?');
  if (!asked.ok) throw new Error(asked.problem.message);

  expect(workspace.followUps.listFor(changeId)).toHaveLength(1);
  expect(asked.value.messages.map(({ text }) => text)).toEqual([
    'Is it certain?',
    'Answer to: Is it certain?',
    'And now?',
  ]);
  expect(asked.value.reviewId).toBe(workspace.aiReviews.listFor(changeId).at(-1)?.id ?? '');
  await Bun.sleep(10);
  await runner.cancelFollowUp(workspace, changeId, asked.value.id);
  await runner.whenIdle();
  const { entries } = workspace.audit.page({ size: 20 });
  const about = entries.filter(({ action }) => action.startsWith('follow_up'));
  expect(about.map(({ action, subject }) => [action, subject])).toEqual([
    ['follow_up_stopped', 'acme/web #12 on laptop'],
    ['follow_up_asked', 'acme/web #12 on laptop'],
    ['follow_up_asked', 'acme/web #12 on laptop'],
  ]);
});

test('a dismissed finding on code that changed since is not kept from the next review', async () => {
  const { workspace, machineId, changeId, fakeEngine, runner } = await setupWorkspace();
  fakeEngine.setReview({ output: { findings: [{ ...aFinding, place: { kind: 'change' } }] } });
  await runner.start(workspace, changeId, withClaude(machineId));
  await runner.whenIdle();
  const [remark] = workspace.remarks.listFor(changeId);
  if (!remark) throw new Error('The finding was not saved');
  workspace.remarks.save({ ...remark, decision: 'dismissed', outdated: true });
  await runner.start(workspace, changeId, withClaude(machineId));
  await runner.whenIdle();
  expect(fakeEngine.reviewRequests[1]?.earlierFindings).toEqual([]);
});

test('a review is told to look again at what was fixed, and not to leave it out', async () => {
  const { workspace, machineId, changeId, fakeEngine, runner } = await setupWorkspace();
  const place = { kind: 'change' } as const;
  fakeEngine.setReview({ output: { findings: [{ ...aFinding, place }] } });
  const review = async () => {
    await runner.start(workspace, changeId, withClaude(machineId));
    await runner.whenIdle();
  };
  await review();
  const [remark] = workspace.remarks.listFor(changeId);
  if (!remark) throw new Error('The finding was not saved');
  const fix = { state: 'accepted', by: 'Laptop', at: remark.createdAt, note: 'Done.' } as const;
  for (const outdated of [false, true]) {
    const words = { text: 'My words', originalText: aFinding.text };
    workspace.remarks.save({ ...remark, ...words, decision: 'fixed', fix, outdated });
    await review();
    expect(fakeEngine.reviewRequests.at(-1)).toMatchObject({
      ...{ earlierFindings: [], acceptedFixes: [{ place, text: aFinding.text }] },
    });
    expect(workspace.remarks.listFor(changeId)).toMatchObject([
      { decision: 'undecided', fix: { state: 'found_again' } },
    ]);
  }
});

const aFinding = {
  severity: 'critical' as const,
  text: 'Total can overflow.',
  explanation: null,
  evidence: null,
  suggestion: null,
  possibleDuplicateOf: null,
};

test('saves review settings, audits changes, discovers tools and models, and enforces tool availability', async () => {
  const { workspace, machineId, changeId, clock, fakeEngine, runner } = await setupWorkspace();
  expect(readReviewSettings(workspace)).toEqual({ tool: 'claude', choices: {} });

  const next = {
    tool: 'codex' as const,
    choices: { codex: { model: 'gpt-5.6-luna', effort: 'low' } },
  };
  expect(saveReviewSettings(workspace, next)).toEqual({ ok: true, value: next });
  expect(readReviewSettings(workspace)).toEqual(next);
  expect(workspace.audit.page({ size: 5 }).entries[0]).toMatchObject({
    action: 'review_settings_changed',
    subject: 'Codex',
  });

  const fakeTools = createFakeReviewTools();
  fakeTools.setFound([
    {
      tool: 'claude',
      path: '/usr/local/bin/claude',
      version: '2.1.358',
      signedIn: true,
      canReview: true,
      problem: null,
    },
    {
      tool: 'codex',
      path: '/usr/local/bin/codex',
      version: '0.179.0',
      signedIn: true,
      canReview: false,
      problem: 'Codex needs Bubblewrap on laptop.',
    },
  ]);
  const found = await findReviewTools(
    workspace,
    { reviewTools: fakeTools.reviewTools, clock },
    machineId,
  );
  expect(found.ok).toBe(true);
  const machine = workspace.machines.find(machineId);
  expect(machine && whyNotHere(machine, { tool: 'claude' })).toBeNull();
  expect(machine && whyNotHere(machine, { tool: 'codex' })).toBe(
    'Codex needs Bubblewrap on laptop.',
  );
  expect(machine && whyNotHere(machine, { tool: 'agy' })).toBe(
    'Antigravity is not installed on laptop.',
  );

  // Starting with an unavailable tool is refused rather than silently picking another.
  const refusedStart = await runner.start(workspace, changeId, {
    machineId,
    tool: 'codex',
    model: 'gpt-5.6-luna',
    effort: 'low',
  });
  expect(refusedStart).toEqual({
    ok: false,
    problem: { code: 'conflict', message: 'Codex needs Bubblewrap on laptop.' },
  });

  // Model listing surfaces models and maps failures cleanly.
  const listed = await listReviewModels(
    workspace,
    { reviewTools: fakeTools.reviewTools, clock },
    machineId,
    'codex',
  );
  expect(listed.ok && listed.value.models[0]?.id).toBe('gpt-5.6-luna');
  fakeTools.failModels({ kind: 'failed', message: 'Not signed in.' });
  const failedList = await listReviewModels(
    workspace,
    { reviewTools: fakeTools.reviewTools, clock },
    machineId,
    'codex',
  );
  expect(failedList).toEqual({
    ok: false,
    problem: { code: 'unavailable', message: 'Not signed in.' },
  });

  // Review persists tool/model/effort/notGiven and passes them to follow-ups.
  fakeTools.setFound([
    {
      tool: 'codex',
      path: '/usr/local/bin/codex',
      version: '0.179.0',
      signedIn: true,
      canReview: true,
      problem: null,
    },
  ]);
  await findReviewTools(workspace, { reviewTools: fakeTools.reviewTools, clock }, machineId);
  fakeEngine.setReview({
    output: { model: 'gpt-5.6-luna', notGiven: ['skills/check/chart.png'] },
  });
  const started = await runner.start(workspace, changeId, {
    machineId,
    tool: 'codex',
    model: 'gpt-5.6-luna',
    effort: 'low',
  });
  expect(started.ok).toBe(true);
  await runner.whenIdle();
  const stored = workspace.aiReviews.listFor(changeId).at(-1);
  expect(stored).toMatchObject({
    tool: 'codex',
    model: 'gpt-5.6-luna',
    effort: 'low',
    notGiven: ['skills/check/chart.png'],
  });
  await runner.askFollowUp(workspace, changeId, {
    reviewId: stored?.id ?? '',
    place: { kind: 'change' },
    question: 'Check again?',
  });
  await runner.whenIdle();
  expect(fakeEngine.followUpRequests[0]).toMatchObject({
    tool: 'codex',
    model: 'gpt-5.6-luna',
    effort: 'low',
  });
});
