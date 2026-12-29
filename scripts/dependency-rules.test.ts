import { afterEach, expect, test } from 'bun:test';
import { access, mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mayImport } from './package-boundaries';

const repository = fileURLToPath(new URL('..', import.meta.url));

// Written out from docs/ARCHITECTURE.md, not read from the configuration being tested.
const allowedImports: Record<string, string[]> = {
  contracts: [],
  diff: [],
  ui: [],
  core: ['contracts', 'diff'],
  db: ['contracts', 'core'],
  machines: ['contracts', 'core'],
  'agent-runtime': ['contracts', 'core'],
  'review-tools': ['contracts', 'core'],
  forge: ['contracts', 'core'],
  jira: ['contracts', 'core'],
  calendar: ['contracts', 'core'],
  testing: ['contracts', 'core', 'diff'],
  hub: [
    'contracts',
    'core',
    'diff',
    'db',
    'machines',
    'agent-runtime',
    'review-tools',
    'forge',
    'jira',
    'calendar',
  ],
  web: ['contracts', 'diff', 'ui'],
};
const names = Object.keys(allowedImports);
const folderOf = (name: string) =>
  `${name === 'hub' || name === 'web' ? 'apps' : 'packages'}/${name}`;

interface Violation {
  from: string;
  to: string;
  rule: { name: string };
}

const temporaryFolders: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryFolders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

/** Runs this repository's rules over a throwaway copy of its layout, holding only these files. */
async function violationsIn(files: Record<string, string>): Promise<Violation[]> {
  const root = await mkdtemp(join(tmpdir(), 'eng-dependency-rules-'));
  temporaryFolders.push(root);

  const dependencies = Object.fromEntries(names.map((name) => [`@eng/${name}`, 'workspace:*']));
  await mkdir(join(root, 'node_modules/@eng'), { recursive: true });
  for (const name of names) {
    const folder = join(root, folderOf(name));
    await Bun.write(
      join(folder, 'package.json'),
      JSON.stringify({ name: `@eng/${name}`, exports: './src/index.ts', dependencies }),
    );
    await Bun.write(join(folder, 'src/index.ts'), 'export {};\n');
    await symlink(folder, join(root, 'node_modules/@eng', name));
  }
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await Bun.write(join(root, path), content);
  }

  const run = Bun.spawn(
    [
      join(repository, 'node_modules/.bin/depcruise'),
      ...['--config', join(repository, '.dependency-cruiser.mjs')],
      ...['--output-type', 'json'],
      ...['apps', 'packages'],
    ],
    { cwd: root, stderr: 'inherit' },
  );
  const report: { summary: { violations: Violation[] } } = JSON.parse(
    await new Response(run.stdout).text(),
  );
  return report.summary.violations;
}

async function rulesBrokenBy(files: Record<string, string>): Promise<string[]> {
  const violations = await violationsIn(files);
  return [...new Set(violations.map((violation) => violation.rule.name))].sort();
}

test('each package can import exactly the packages the architecture allows', async () => {
  const pairs = names.flatMap((from) =>
    names.filter((to) => to !== from).map((to) => ({ from, to })),
  );
  const violations = await violationsIn(
    Object.fromEntries(
      pairs.map(({ from, to }) => [
        `${folderOf(from)}/src/imports-${to}.ts`,
        `import '@eng/${to}';\n`,
      ]),
    ),
  );

  // An app also breaks the deep import rule, so a pair can be reported twice.
  const refused = [...new Set(violations.map(({ from, to }) => `${from} -> ${to}`))].sort();
  const expected = pairs
    .filter(({ from, to }) => !allowedImports[from]?.includes(to))
    .map(({ from, to }) => `${folderOf(from)}/src/imports-${to}.ts -> ${folderOf(to)}/src/index.ts`)
    .sort();
  expect(refused).toEqual(expected);
});

test.each([
  ['type-only import', "import type { Db } from '@eng/db';\nexport type A = Db;\n"],
  ['inline type import', "export type A = import('@eng/db').Db;\n"],
  ['dynamic import', "export const load = () => import('@eng/db');\n"],
  ['re-export', "export * from '@eng/db';\n"],
])('a forbidden %s is refused', async (_form, source) => {
  expect(await rulesBrokenBy({ 'packages/core/src/a.ts': source })).toEqual([
    'boundary-packages-core',
  ]);
});

test('only tests can import the fakes', async () => {
  const source = "import '@eng/testing';\n";
  expect(await rulesBrokenBy({ 'packages/db/src/a.test.ts': source })).toEqual([]);
  expect(await rulesBrokenBy({ 'packages/db/src/a.ts': source })).toEqual(['boundary-packages-db']);
});

test('a deep import by package name is refused', async () => {
  expect(
    await rulesBrokenBy({
      'packages/contracts/src/inner.ts': 'export const inner = 1;\n',
      'apps/web/src/a.ts': "import '@eng/contracts/src/inner';\n",
    }),
  ).toEqual(['no-unresolved-import']);
});

test('a deep import by relative path is refused', async () => {
  expect(
    await rulesBrokenBy({
      'packages/contracts/src/inner.ts': 'export const inner = 1;\n',
      'apps/web/src/a.ts': "import '../../../packages/contracts/src/inner';\n",
    }),
  ).toEqual(['no-import-outside-package', 'no-relative-import-between-packages']);
});

test('a relative import of another package is refused, even of its index', async () => {
  expect(
    await rulesBrokenBy({
      'apps/web/src/a.ts': "import '../../../packages/contracts/src/index';\n",
    }),
  ).toEqual(['no-relative-import-between-packages']);
});

test.each([
  ['', ''],
  ['type-only ', 'type '],
])('a %scycle is refused', async (_label, keyword) => {
  expect(
    await rulesBrokenBy({
      'packages/core/src/a.ts': `import ${keyword}{ B } from './b';\nexport type A = B;\n`,
      'packages/core/src/b.ts': `import ${keyword}{ A } from './a';\nexport type B = A;\n`,
    }),
  ).toEqual(['no-cycle']);
});

test('a package missing from the rules is refused', async () => {
  expect(
    await rulesBrokenBy({
      'packages/newcomer/src/a.ts': "import './b';\n",
      'packages/newcomer/src/b.ts': '',
    }),
  ).toEqual(['package-without-boundary']);
});

test('every workspace has rules, even while it imports nothing', async () => {
  const workspaces: string[] = [];
  for (const parent of ['apps', 'packages']) {
    for (const folder of await readdir(join(repository, parent))) {
      const manifest = join(repository, parent, folder, 'package.json');
      const isWorkspace = await access(manifest).then(
        () => true,
        () => false,
      );
      if (isWorkspace) workspaces.push(`${parent}/${folder}`);
    }
  }
  expect(Object.keys(mayImport).sort()).toEqual(workspaces.sort());
  expect(names.map(folderOf).sort()).toEqual(workspaces);
});

test.each([
  ['scripts', 'scripts/shared.ts'],
  ['e2e', 'e2e/shared.ts'],
  ['the root', 'shared.ts'],
  ['the root, as JSON', 'shared.json'],
  ['packages itself', 'packages/shared.ts'],
  ['apps itself', 'apps/shared.ts'],
  ['a folder nobody listed', 'tools/deep/shared.ts'],
])('code cannot import from %s', async (_place, target) => {
  const importers = ['packages/core', 'packages/contracts', 'apps/web', 'apps/hub'];
  const violations = await violationsIn({
    [target]: target.endsWith('.json') ? '{}' : "export * from '../packages/db/src/index';\n",
    ...Object.fromEntries(
      importers.map((folder) => [`${folder}/src/a.ts`, `import '../../../${target}';\n`]),
    ),
  });
  const refused = violations.filter(({ to }) => to === target).map(({ from }) => from);
  expect([...new Set(refused)].sort()).toEqual(
    importers.map((folder) => `${folder}/src/a.ts`).sort(),
  );
});

test('code cannot import a file outside the repository', async () => {
  const outside = join(await mkdtemp(join(tmpdir(), 'eng-outside-')), 'shared.ts');
  temporaryFolders.push(dirname(outside));
  await Bun.write(outside, 'export {};\n');
  expect(await rulesBrokenBy({ 'packages/core/src/a.ts': `import '${outside}';\n` })).toEqual([
    'no-import-outside-package',
  ]);
});

test('a build output is not a way around the rules', async () => {
  expect(
    await rulesBrokenBy({
      'apps/web/dist/assets/index.js': '',
      'apps/hub/src/a.ts': "import '../../web/dist/assets/index.js';\n",
    }),
  ).toContain('no-import-outside-package');
});

test('product code cannot reach the fakes through a test file', async () => {
  expect(
    await rulesBrokenBy({
      'packages/db/src/a.test.ts': "export * from '@eng/testing';\n",
      'packages/db/src/a.ts': "import './a.test';\n",
    }),
  ).toEqual(['no-import-of-test-file']);
});

test('an npm package has to be declared by the package that uses it', async () => {
  const library = {
    'node_modules/library/package.json': '{"name":"library","main":"dist/index.js"}',
  };
  expect(
    await rulesBrokenBy({
      ...library,
      'node_modules/library/dist/index.js': '',
      'packages/core/src/a.ts': "import 'library';\n",
    }),
  ).toEqual(['no-undeclared-dependency']);
});

test.each([
  ['packages/diff/src/fixtures/sample.ts', './fixtures/sample'],
  ['packages/diff/fixtures/sample.ts', '../fixtures/sample'],
  ['packages/diff/dist/sample.js', '../dist/sample.js'],
  ['packages/diff/coverage/sample.js', '../coverage/sample.js'],
])('only tests can import %s, which the reference check does not read', async (target, path) => {
  const source = `import '${path}';\n`;
  expect(await rulesBrokenBy({ [target]: '', 'packages/diff/src/a.ts': source })).toEqual([
    'no-import-of-unread-file',
  ]);
  expect(await rulesBrokenBy({ [target]: '', 'packages/diff/src/a.test.ts': source })).toEqual([]);
});

test('the testing package can use its own fixtures', async () => {
  expect(
    await rulesBrokenBy({
      'packages/testing/src/fixtures/sample.ts': '',
      'packages/testing/src/a.ts': "import './fixtures/sample';\n",
    }),
  ).toEqual([]);
});
