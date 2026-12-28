import { expect, test } from 'bun:test';
import { isTestFile } from './is-test-file';

test.each([
  'src/total.test.ts',
  'src/total.spec.tsx',
  'src/modules/campaign/__tests__/collab.resolver.test.ts',
  'src/__tests__/helpers.ts',
  '__tests__/app/__snapshots__/MainScreen.test.tsx.snap',
  '__mocks__/fileMock.js',
  '__e2e__/tests/fan/registration.yaml',
  'tests/coworkers/routine.test.mjs',
  'e2e/login.ts',
  'cypress/support/commands.js',
  'web/login.cy.ts',
  'api/app.e2e-spec.ts',
  'api/test_total.py',
  'api/total_test.py',
  'api/conftest.py',
  'api/tests/factories.py',
  'pkg/total_test.go',
  'spec/models/user_spec.rb',
  'src/test/java/acme/Helper.java',
  'src/acme/TotalTest.java',
  'Acme.Tests/Helper.cs',
  'lib/total_test.dart',
])('%s is a test', (path) => {
  expect(isTestFile(path)).toBe(true);
});

test.each([
  'src/total.ts',
  'src/latest.ts',
  'src/contest.py',
  'src/testimonials/list.tsx',
  'src/attestation.go',
  'src/Latest.java',
  'src/inspect.rb',
  'src/special.spec.md',
  'openapi/openapi.spec.yaml',
  'docs/testing.md',
  'src/test-results-page.tsx',
  'src/protest/index.ts',
  'vitest.config.ts',
])('%s is not a test', (path) => {
  expect(isTestFile(path)).toBe(false);
});
