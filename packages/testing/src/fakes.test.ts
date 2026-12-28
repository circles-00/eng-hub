import {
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
