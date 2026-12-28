// The table under "Dependency rules" in docs/ARCHITECTURE.md, as code.
const adapters = ['db', 'machines', 'agent-runtime', 'claude', 'forge', 'jira'].map(
  (name) => `packages/${name}`,
);
const contracts = 'packages/contracts';
const core = 'packages/core';
const diff = 'packages/diff';
const testing = 'packages/testing';
const ui = 'packages/ui';

const mayImport = {
  [contracts]: [],
  [diff]: [],
  [ui]: [],
  [core]: [contracts, diff],
  ...Object.fromEntries(adapters.map((adapter) => [adapter, [contracts, core]])),
  [testing]: [contracts, core, diff],
  'apps/hub': [contracts, core, diff, ...adapters],
  'apps/web': [contracts, diff, ui],
};

const usesFakesInTests = [core, ...adapters, 'apps/hub'];
const testFile = '\\.test\\.tsx?$';
const anyOurs = '^(apps|packages)/[^/]+/';

function boundary(folder, allowed, from) {
  return {
    severity: 'error',
    from: { path: `^${folder}/`, ...from },
    to: { path: anyOurs, pathNot: `^(${[folder, ...allowed].join('|')})/` },
  };
}

const boundaries = Object.entries(mayImport).flatMap(([folder, allowed]) => {
  const name = `boundary-${folder.replace('/', '-')}`;
  if (!usesFakesInTests.includes(folder)) return [{ name, ...boundary(folder, allowed) }];
  return [
    { name, ...boundary(folder, allowed, { pathNot: testFile }) },
    {
      name: `${name}-tests`,
      ...boundary(folder, [...allowed, testing], { path: `^${folder}/.*${testFile}` }),
    },
  ];
});

export default {
  forbidden: [
    ...boundaries,
    {
      name: 'package-without-boundary',
      comment: 'Add the new package to mayImport in this file.',
      severity: 'error',
      from: { path: anyOurs, pathNot: `^(${Object.keys(mayImport).join('|')})/` },
      to: {},
    },
    {
      name: 'no-deep-import',
      comment: 'Import another package by its name; it exports through its index.ts.',
      severity: 'error',
      from: { path: '^((?:apps|packages)/[^/]+)/' },
      to: { path: anyOurs, pathNot: ['^$1/', '^packages/[^/]+/src/index\\.ts$'] },
    },
    {
      name: 'no-relative-import-between-packages',
      severity: 'error',
      from: { path: '^((?:apps|packages)/[^/]+)/' },
      to: { path: anyOurs, pathNot: '^$1/', dependencyTypes: ['local'] },
    },
    { name: 'no-cycle', severity: 'error', from: {}, to: { circular: true } },
    { name: 'no-unresolved-import', severity: 'error', from: {}, to: { couldNotResolve: true } },
    {
      name: 'no-undeclared-dependency',
      severity: 'error',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '/dist/' },
    tsPreCompilationDeps: true,
    builtInModules: { add: ['bun', 'bun:test', 'bun:sqlite'] },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'types', 'default'],
    },
  },
};
