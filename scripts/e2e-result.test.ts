import { afterEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('..', import.meta.url));
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

/** Runs this repository's Playwright configuration over one throwaway test file. */
async function runE2e(source: string, ...options: string[]) {
  const folder = await mkdtemp(join(tmpdir(), 'eng-e2e-result-'));
  folders.push(folder);
  await mkdir(join(folder, 'node_modules'));
  await symlink(
    join(repository, 'node_modules/@playwright'),
    join(folder, 'node_modules/@playwright'),
  );
  await Bun.write(join(folder, 'package.json'), '{"type":"module"}');
  await Bun.write(
    join(folder, 'playwright.config.ts'),
    `import config from '${join(repository, 'playwright.config')}';
     export default { ...config, testDir: '.', outputDir: 'results' };`,
  );
  await Bun.write(
    join(folder, 'a.e2e.ts'),
    `import { expect, test } from '@playwright/test';\n${source}\n`,
  );
  const run = Bun.spawn(
    [join(repository, 'node_modules/.bin/playwright'), 'test', '--project=desktop', ...options],
    { cwd: folder, stderr: 'pipe' },
  );
  const [exitCode, stdout, stderr] = await Promise.all([
    run.exited,
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  return { passed: exitCode === 0, output: stdout + stderr };
}

test('a run where every test passes is a pass', async () => {
  expect((await runE2e("test('works', () => {});")).passed).toBe(true);
});

test.each([
  ['skipped in its body', "test('later', ({}, info) => info.skip(true, 'why'));"],
  [
    'skipped by a condition',
    "test('later', ({ browserName }) => test.skip(browserName === 'chromium'));",
  ],
  ['skipped from a hook', "test.beforeEach(({}, info) => info.skip()); test('later', () => {});"],
  ['marked fixme', "test('later', ({}, info) => info.fixme());"],
  ['declared skipped', "test.skip('later', () => {});"],
  ['expected to fail', "test('later', ({}, info) => { info.fail(); expect(1).toBe(2); });"],
])('a test that is %s fails the run and is named', async (_how, source) => {
  const { passed, output } = await runE2e(`test('works', () => {});\n${source}`);
  expect(passed).toBe(false);
  expect(output).toMatch(/did not have to pass:\n.*a\.e2e\.ts.*later/s);
});

test('a run without any test fails', async () => {
  const { passed, output } = await runE2e('', '--pass-with-no-tests');
  expect(passed).toBe(false);
  expect(output).toContain('No tests ran');
});
