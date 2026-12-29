import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findProblems } from './check-references';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'eng-references-'));
});

afterEach(() => rm(root, { recursive: true }));

async function referencesRefusedIn(files: Record<string, string>): Promise<string[]> {
  for (const [path, content] of Object.entries(files)) await Bun.write(join(root, path), content);
  return (await findProblems(root)).map(({ file, reference }) => `${file}: ${reference}`);
}

const tokens = '../../../packages/ui/src/tokens.css';
const worker = '../../../packages/db/src/worker.ts';

test.each([
  ['a CSS import', 'a.css', `@import "${tokens}";`, tokens],
  ['an unquoted CSS url', 'a.css', `a { background: url(${tokens}) }`, tokens],
  ['a CSS module composition', 'a.module.css', `.a { composes: b from '${tokens}'; }`, tokens],
  ['a worker', 'a.ts', `new Worker(new URL('${worker}', import.meta.url));`, worker],
  [
    'a glob',
    'a.ts',
    "import.meta.glob('../../../packages/*/src/*.ts');",
    '../../../packages/*/src/*.ts',
  ],
  ['a template', 'a.ts', `import(\`../../../packages/\${name}/src/a.ts\`);`, '../../../packages/$'],
  ['the start of a built path', 'a.ts', "const a = '../../../' + b;", '../../../'],
  ['a type reference', 'a.ts', `/// <reference path="${worker}" />`, worker],
  ['a page', 'a.html', `<link href="${tokens}">`, tokens],
  [
    'a detour through its own folder',
    'a.ts',
    "f('./b/../../../ui/src/a.ts')",
    './b/../../../ui/src/a.ts',
  ],
  ['a kind of file nobody listed', 'a.wgsl', `#include "${worker}"`, worker],
])('%s cannot leave the package', async (_kind, name, content, reference) => {
  expect(await referencesRefusedIn({ [`apps/web/src/${name}`]: content })).toEqual([
    `apps/web/src/${name}: ${reference}`,
  ]);
});

test('the advice for a package that may not be used is not to export more of it', async () => {
  const content = "new Worker('@eng/db/src/worker.ts'); new Worker('@eng/ui/src/worker.ts');";
  await Bun.write(join(root, 'apps/web/src/a.ts'), content);
  const advice = (await findProblems(root)).map((problem) => problem.advice);
  expect(advice).toEqual([
    expect.stringContaining('is not allowed in apps/web'),
    expect.stringContaining('Export it from that index.ts'),
  ]);
});

test('a manifest cannot link to a folder outside its package', async () => {
  const manifest = '{ "dependencies": { "db": "file:../db" } }';
  expect(await referencesRefusedIn({ 'packages/core/package.json': manifest })).toEqual([
    'packages/core/package.json: ../db',
  ]);
});

test('paths inside the package, and dots that are not paths, are fine', async () => {
  expect(
    await referencesRefusedIn({
      'apps/web/src/screens/a.tsx': "import '../call-hub'; const all = [...first, ...second];",
      'apps/web/src/a.css': "@import '../styles/a.css'; a { background: url('./b.svg#c') }",
      'apps/web/tsconfig.json': '{ "extends": "../../tsconfig.base.json" }',
      'apps/web/node_modules/a/index.js': `import '${worker}';`,
      'apps/web/dist/index.js': `import '${worker}';`,
      'packages/core/coverage/lcov-report/index.html': `<a href="${worker}">`,
    }),
  ).toEqual([]);
});

test('only the exempted file can use an exempted path', async () => {
  const source = "new URL('../../web/dist', import.meta.url);";
  expect(
    await referencesRefusedIn({ 'apps/hub/src/main.ts': source, 'apps/hub/src/other.ts': source }),
  ).toEqual(['apps/hub/src/other.ts: ../../web/dist']);
});

test('a package name in CSS obeys the same table as an import', async () => {
  expect(
    await referencesRefusedIn({
      'apps/web/src/allowed.css': "@import '@eng/ui';",
      'apps/web/src/deep.css': "@import '@eng/ui/src/tokens.css';",
      'apps/web/src/deep-by-folder.css': "@import '../node_modules/@eng/ui/src/tokens.css';",
      'packages/ui/src/refused.css': "@import '@eng/web';",
    }),
  ).toEqual([
    'apps/web/src/deep-by-folder.css: ../node_modules/@eng/ui/src/tokens.css',
    'apps/web/src/deep.css: @eng/ui/src/tokens.css',
    'packages/ui/src/refused.css: @eng/web',
  ]);
});

test('only tests can name the fakes', async () => {
  const source = "import.meta.resolve('@eng/testing');";
  expect(
    await referencesRefusedIn({
      'packages/db/src/a.ts': source,
      'packages/db/src/a.test.ts': source,
    }),
  ).toEqual(['packages/db/src/a.ts: @eng/testing']);
});

test('fixtures are data, wherever they are', async () => {
  const diff = "+import { a } from '../../../../utils/a';\n+import '@eng/web';";
  expect(
    await referencesRefusedIn({
      'packages/diff/src/fixtures/large.diff': diff,
      'packages/testing/fixtures/github/pull-request.json': JSON.stringify({ diff }),
      'packages/diff/src/large.diff': diff,
    }),
  ).toEqual([
    'packages/diff/src/large.diff: ../../../../utils/a',
    'packages/diff/src/large.diff: @eng/web',
  ]);
});

test('a folder is skipped only where a tool writes it', async () => {
  const source = `new URL('${worker}', import.meta.url);`;
  expect(
    await referencesRefusedIn({
      'packages/core/src/coverage/tickets.ts': source,
      'packages/core/src/my-fixtures/a.ts': source,
    }),
  ).toEqual([
    `packages/core/src/coverage/tickets.ts: ${worker}`,
    `packages/core/src/my-fixtures/a.ts: ${worker}`,
  ]);
});

test('a test can use a path that climbs out as bad input, but product code cannot', async () => {
  const source = "read('../../../etc/passwd');";
  expect(
    await referencesRefusedIn({
      'packages/core/src/a.test.ts': source,
      'apps/web/src/a.test.tsx': source,
      'packages/core/src/a.ts': source,
    }),
  ).toEqual(['packages/core/src/a.ts: ../../../etc/passwd']);
});

test('a sentence that names an allowed package is fine', async () => {
  expect(
    await referencesRefusedIn({
      'packages/core/src/a.ts': [
        '// The shape comes from @eng/contracts.',
        '/* See [@eng/contracts], or @eng/diff? Both start with @eng/. */',
        '// @eng/contracts-like names are not ours.',
      ].join('\n'),
      'packages/core/src/b.ts': '// The rows come from @eng/db.',
    }),
  ).toEqual(['packages/core/src/b.ts: @eng/db.']);
});

test('a manifest can declare packages, but not reach into them', async () => {
  expect(
    await referencesRefusedIn({
      'packages/core/package.json':
        '{ "name": "@eng/core", "devDependencies": { "@eng/testing": "workspace:*" }, "main": "@eng/db/src/a.ts" }',
    }),
  ).toEqual(['packages/core/package.json: @eng/db/src/a.ts']);
});

test('each refusal says what to do', async () => {
  await referencesRefusedIn({
    'packages/core/src/a.css':
      "@import '../../ui/src/a.css'; @import '@eng/ui'; @import '@eng/diff/a';",
  });
  const [path, name, deep] = (await findProblems(root)).map(({ advice }) => advice);
  expect(path).toContain('leads out of packages/core');
  expect(path).toContain('exemptions in scripts/check-references.ts');
  expect(name).toContain('mayImport in scripts/package-boundaries.ts');
  expect(deep).toContain('"@eng/diff"');
  expect(deep).toContain('index.ts');
});
