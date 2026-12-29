import {
  createFakeAgentRuntime,
  createFakeForge,
  createFakeIssueTracker,
  createFakeMachines,
  createFakeNotifier,
  createFakePasskeys,
  createFakePasswords,
  createFakeReviewEngine,
  createFakeRunningTimer,
  createFakeSessions,
  createFakeWorkspaceContexts,
  createFakeWorkspaces,
  fakePasswordHasher,
  testAgentRuntime,
  testBranches,
  testForge,
  testIssueTracker,
  testMachines,
  testNotifier,
  testPasskeyRepository,
  testPasswordHasher,
  testPasswordRepository,
  testReviewEngine,
  testRunningTimerRepository,
  testSessionRepository,
  testWorkspaceContexts,
  testWorkspaceRepository,
} from './index';

testWorkspaceRepository(createFakeWorkspaces);
testPasswordRepository(createFakePasswords);
testSessionRepository(createFakeSessions);
testPasskeyRepository(createFakePasskeys);
testRunningTimerRepository(createFakeRunningTimer);
testWorkspaceContexts(createFakeWorkspaceContexts);
testPasswordHasher(fakePasswordHasher);
testNotifier('fake notifier', () => {
  const fake = createFakeNotifier();
  return { notifier: fake.notifier, delivered: () => fake.sent };
});
testForge('fake forge', createFakeForge);
testIssueTracker('fake issue tracker', createFakeIssueTracker);
testBranches(async () => {
  const { copies } = createFakeMachines(['laptop']);
  const branch = 'feature';
  return {
    branches: copies.branches,
    machine: { id: 'laptop', device: 'laptop', login: null },
    wanted: { checkout: '/home/sam/web', branch, target: 'main', headCommit: 'a'.repeat(40) },
    place: 'acme/worktrees/fix',
    change: async (folder) => copies.work(folder).uncommitted.push('a.txt'),
    merge: async () => copies.setMerge({}),
    leave: async () => copies.folders.delete(branch),
  };
});

testMachines(async () => {
  const { machines, device } = createFakeMachines();
  const laptop = device('laptop');
  laptop.letsHubIn = false;
  return {
    machines,
    user: 'sam',
    letHubIn: async () => Object.assign(laptop, { letsHubIn: true }),
    sleep: async () => Object.assign(laptop, { awake: false }),
    wake: async () => Object.assign(laptop, { awake: true }),
    changeIdentity: async () => Object.assign(laptop, { identity: 'reinstalled' }),
    stop: async () => {},
  };
});
testAgentRuntime(async () => {
  const fake = createFakeAgentRuntime();
  const machine = { id: 'laptop', device: 'laptop', login: null };
  const question = {
    id: 'question',
    kind: 'question' as const,
    text: 'Do you want to proceed?',
    options: [
      { key: '1', label: 'Yes', detail: null, isCurrent: false },
      { key: '2', label: 'No', detail: null, isCurrent: false },
    ],
    actions: [],
    leftOut: [],
  };
  return {
    runtime: fake.runtime,
    host: { machine, session: 'eng-work' },
    otherHost: { machine, session: 'eng-side' },
    folder: '/home/sam/web',
    work: async (id) => fake.set(id, { activity: 'waiting' }),
    ask: async (id) => fake.set(id, { activity: 'asking' }, question),
    askTwice: async (id) =>
      fake.set(id, { activity: 'asking' }, question, { ...question, id: 'next' }),
    runInShell: async (id) => void fake.shells.get(id)?.running.push('sleep'),
    sleep: async () => fake.setUnreachable('laptop', 'no_answer'),
    wake: async () => fake.setUnreachable('laptop'),
    stop: async () => {},
  };
});

testReviewEngine('fake review engine', async () => {
  const fake = createFakeReviewEngine();
  return {
    engine: fake.engine,
    makeReviewRequest: (overrides = {}) => ({
      reviewId: 'rev-1',
      workspaceId: 'acme',
      machine: { id: 'm1', device: 'hub', login: null },
      checkoutFolder: '/home/sam/web',
      claudeFolder: null,
      staysLocal: false,
      standingRule: null,
      ...{ tool: 'claude', model: null, effort: null },
      library: { folder: '.local/share/eng-system/acme/library', rules: '', skills: [] },
      reviewRules: 'Review carefully.',
      earlierFindings: [],
      acceptedFixes: [],
      headCommit: 'a'.repeat(40),
      baseBranch: 'main',
      change: {
        title: 'Retry failed refunds',
        description: 'Retry timeouts.',
        sourceBranch: 'fix/WEB-42',
        targetBranch: 'main',
      },
      diff: 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-old\n+new',
      existingComments: [],
      ticket: null,
      onProgress: () => {},
      ...overrides,
    }),
    holdNextReview: () => fake.setReview({ hold: true }),
    expireSessions: () => fake.expireSessions(),
    stop: async () => fake.release(),
  };
});
