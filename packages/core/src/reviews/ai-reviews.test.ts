import { expect, test } from 'bun:test';
import type { LiveEvent } from '@eng/contracts';
import {
  addWorldChange,
  createFakeClock,
  createFakeForge,
  createFakeMachines,
  createFakeReviewEngine,
  createFakeTicketReader,
  createFakeWorkspaceContexts,
  createForgeWorld,
  fakeFingerprint,
  requestReview,
} from '@eng/testing';
import { createItem, sharedLibrary, workspaceLibrary } from '../library/items';
import { currentLibrary } from '../library/sync';
import { addMachine } from '../machines/machines';
import { createAiReviewRunner } from './ai-reviews';
import { openChange } from './open-change';
import { addProject } from './projects';
import { changeRemark } from './remarks';
import { composeReviewRules, defaultReviewRules } from './review-rules';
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

test('composeReviewRules applies default RV-17 rules unless workspace defines a review rule', () => {
  const clock = createFakeClock();
  const contexts = createFakeWorkspaceContexts(clock);
  const workspace = contexts.create('acme');
  const shared = sharedLibrary(contexts.create('shared').library);

  expect(composeReviewRules(workspace, shared)).toBe(defaultReviewRules);

  createItem(workspaceLibrary(workspace), clock, {
    kind: 'rule',
    name: 'style',
    description: 'Prefer plain functions.',
  });
  const combined = composeReviewRules(workspace, shared);
  expect(combined).toContain('# Default code review rules');
  expect(combined).toContain('# Rule: style');

  createItem(workspaceLibrary(workspace), clock, {
    kind: 'rule',
    name: 'review',
    description: 'Custom workspace review instructions.',
  });
  const overridden = composeReviewRules(workspace, shared);
  expect(overridden).not.toContain('# Default code review rules');
  expect(overridden).toContain('Custom workspace review instructions.');
});

async function setupWorkspace() {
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

  workspace.connections.add({ id: 'c1', service: 'github', label: 'GitHub', address: null });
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
    currentLibrary: (ws: typeof workspace) => currentLibrary(ws, shared),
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
      size: { files: 1, additions: 2, deletions: 1 },
      checks: 'passed',
      mine: false,
      request: { at: '2026-01-03T09:00:00.000Z', groups: [] },
      reviewed: null,
    },
    hidden: null,
    looked: null,
    reviewedCommit: null,
  });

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
  });

  return {
    clock,
    workspace,
    machineId: addedMachine.value.id,
    changeId,
    device,
    events,
    fakeEngine,
    runner,
    openForge,
  };
}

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

  const started = await runner.start(workspace, changeId, machineId);
  expect(started.ok).toBe(true);
  await runner.whenIdle();

  // Library was synced to the machine (SK-3).
  expect(device('laptop').files.has('.local/share/eng-system/acme/library/rules.md')).toBe(true);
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

  const second = await runner.start(workspace, changeId, machineId);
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
  const started = await runner.start(workspace, changeId, machineId);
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
  });
  restarted.settle(workspace);

  const stored = workspace.aiReviews.listFor(changeId).at(-1);
  expect(stored?.state).toBe('interrupted');
  expect(stored?.problem).toContain('restarted');
  expect(workspace.audit.page({ size: 5 }).entries[0]?.action).toBe('ai_review_interrupted');

  fakeEngine.release();
  await runner.whenIdle();
});

test('streams follow-up answers and records errors when session is unavailable', async () => {
  const { workspace, machineId, changeId, fakeEngine, runner, events } = await setupWorkspace();
  fakeEngine.setFollowUp({ chunks: ['First part, ', 'second part.'] });
  const started = await runner.start(workspace, changeId, machineId);
  expect(started.ok).toBe(true);
  await runner.whenIdle();
  const reviewId = started.ok ? started.value.id : '';

  const asked = await runner.askFollowUp(workspace, changeId, {
    reviewId,
    place: { kind: 'lines', path: 'src/total.ts', side: 'new', start: 2, end: 2 },
    question: 'Why does this matter?',
  });
  expect(asked.ok).toBe(true);
  await runner.whenIdle();

  const thread = workspace.followUps.listFor(changeId)[0];
  expect(thread?.state).toBe('idle');
  expect(thread?.messages.map((m) => [m.role, m.text])).toEqual([
    ['user', 'Why does this matter?'],
    ['assistant', 'First part, second part.'],
  ]);
  expect(events.some((e) => e.type === 'follow_up' && e.thread.streaming === 'First part, ')).toBe(
    true,
  );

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
});
