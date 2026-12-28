import {
  createFakeForge,
  createFakeIssueTracker,
  createFakeMachines,
  createFakePasskeys,
  createFakePasswords,
  createFakeReviewEngine,
  createFakeRunningTimer,
  createFakeSessions,
  createFakeWorkspaceContexts,
  createFakeWorkspaces,
  fakePasswordHasher,
  testForge,
  testIssueTracker,
  testMachines,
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
testForge('fake forge', createFakeForge);
testIssueTracker('fake issue tracker', createFakeIssueTracker);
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
      ...{ tool: 'claude', model: null, effort: null },
      library: { folder: '.local/share/eng-system/acme/library', rules: '', skills: [] },
      reviewRules: 'Review carefully.',
      earlierFindings: [],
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
