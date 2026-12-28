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
      'packages/ui/src/unknown.css': "@import '@eng/newcomer';",
    }),
  ).toEqual([
    'apps/web/src/deep-by-folder.css: ../node_modules/@eng/ui/src/tokens.css',
    'apps/web/src/deep.css: @eng/ui/src/tokens.css',
    'packages/ui/src/refused.css: @eng/web',
    'packages/ui/src/unknown.css: @eng/newcomer',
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
