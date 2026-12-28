import {
  createFakeAgentRuntime,
  createFakeForge,
  createFakeIssueTracker,
  createFakeMachines,
  createFakePasskeys,
  createFakePasswords,
  createFakeRunningTimer,
  createFakeSessions,
  createFakeWorkspaceContexts,
  createFakeWorkspaces,
  fakePasswordHasher,
  testAgentRuntime,
  testForge,
  testIssueTracker,
  testMachines,
  testPasskeyRepository,
  testPasswordHasher,
  testPasswordRepository,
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
testAgentRuntime(async () => {
  const fake = createFakeAgentRuntime();
  const machine = { id: 'laptop', device: 'laptop', login: null };
  const question = {
    id: 'question',
    text: 'Do you want to proceed?',
    options: [
      { key: '1', label: 'Yes' },
      { key: '2', label: 'No' },
    ],
  };
  return {
    runtime: fake.runtime,
    host: { machine, session: 'eng-work', folder: 'work' },
    otherHost: { machine, session: 'eng-side', folder: 'side' },
    folder: '/home/sam/web',
    work: async (id) => fake.set(id, { activity: 'waiting' }),
    ask: async (id) => fake.set(id, { activity: 'asking' }, question),
    sleep: async () => fake.setUnreachable('laptop', 'no_answer'),
    wake: async () => fake.setUnreachable('laptop'),
    stop: async () => {},
  };
});
