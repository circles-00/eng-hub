// "Dependency rules" in docs/ARCHITECTURE.md and docs/decisions/0002, as code.
// Used by .dependency-cruiser.mjs and check-references.ts.

const adapters = [
  'db',
  'machines',
  'agent-runtime',
  'review-tools',
  'forge',
  'jira',
  'redmine',
  'calendar',
].map((name) => `packages/${name}`);
const contracts = 'packages/contracts';
const core = 'packages/core';
const diff = 'packages/diff';
const ui = 'packages/ui';

export const testing = 'packages/testing';

/** What each package may import, besides its own files. */
export const mayImport: Readonly<Record<string, readonly string[]>> = {
  [contracts]: [],
  [diff]: [],
  [ui]: [],
  [core]: [contracts, diff],
  ...Object.fromEntries(adapters.map((adapter) => [adapter, [contracts, core]])),
  [testing]: [contracts, core, diff],
  'apps/hub': [contracts, core, diff, ...adapters],
  'apps/web': [contracts, diff, ui],
};

/** Packages whose test files may also import `testing`. */
export const usesFakesInTests: readonly string[] = [core, ...adapters, 'apps/hub'];

export const testFile = '\\.test\\.tsx?$';

/** Data and tool output. check-references.ts does not read these, so product code can't import them. */
export const unreadFolder = '^(apps|packages)/[^/]+/(dist/|coverage/|fixtures/|.*/fixtures/)';
