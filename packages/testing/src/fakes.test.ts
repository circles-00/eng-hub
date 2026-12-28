import {
  createFakePasskeys,
  createFakePasswords,
  createFakeSessions,
  createFakeWorkspaceContexts,
  createFakeWorkspaces,
  fakePasswordHasher,
  testPasskeyRepository,
  testPasswordHasher,
  testPasswordRepository,
  testSessionRepository,
  testWorkspaceContexts,
  testWorkspaceRepository,
} from './index';

testWorkspaceRepository(createFakeWorkspaces);
testPasswordRepository(createFakePasswords);
testSessionRepository(createFakeSessions);
testPasskeyRepository(createFakePasskeys);
testWorkspaceContexts(createFakeWorkspaceContexts);
testPasswordHasher(fakePasswordHasher);
