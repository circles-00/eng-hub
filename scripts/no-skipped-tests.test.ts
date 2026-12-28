import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('..', import.meta.url));

/** Lints each source as its own test file and returns the sources that were refused. */
async function refusedBy(extension: string, sources: string[]): Promise<string[]> {
  const folder = await mkdtemp(join(tmpdir(), 'eng-lint-'));
  try {
    const nameOf = (index: number) => `${index}${extension}`;
    await Promise.all(
      sources.map((source, index) => Bun.write(join(folder, nameOf(index)), `${source}\n`)),
    );
    const run = Bun.spawn(
      [
        join(repository, 'node_modules/.bin/biome'),
        ...[
          'lint',
          `--config-path=${repository}`,
          '--reporter=json',
          '--max-diagnostics=none',
          '.',
        ],
      ],
      { cwd: folder, stderr: 'ignore' },
    );
    const report: { diagnostics: { severity: string; location: { path: string } }[] } = JSON.parse(
      await new Response(run.stdout).text(),
    );
    const refused = new Set(
      report.diagnostics
        .filter(({ severity }) => severity === 'error')
        .map(({ location }) => location.path),
    );
    return sources.filter((_source, index) => refused.has(nameOf(index)));
  } finally {
    await rm(folder, { recursive: true });
  }
}

const skippedOrFocused = [
  "test.skip('a', run);",
  "test.only('a', run);",
  "test.todo('a');",
  "test.failing('a', run);",
  "test.fixme('a', run);",
  "test.skipIf(true)('a', run);",
  "test.if(false)('a', run);",
  "test.skip.each([1])('a', run);",
  "test('a', () => { test.skip(); });",
  "xit('a', () => {});",
  "describe.skip('a', run);",
  "describe.only('a', run);",
  "test.describe.skip('a', run);",
  "test.describe.only('a', run);",
];
const running = ["test('a', run);", "test.each([1])('a', run);", "test.describe('a', run);"];

test.each(['.test.ts', '.e2e.ts'])(
  'lint refuses skipped and focused tests in *%s',
  async (extension) => {
    expect(await refusedBy(extension, [...skippedOrFocused, ...running])).toEqual(skippedOrFocused);
  },
);
