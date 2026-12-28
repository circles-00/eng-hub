import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mayImport, testFile, testing, usesFakesInTests } from './package-boundaries';

// dependency-cruiser sees imports between modules. This sees every other way to name a file, such
// as CSS, workers and globs, by looking at the paths themselves and not at the syntax around them.

export interface Problem {
  file: string;
  reference: string;
  reason: string;
}

const exemptions: readonly { file: RegExp; target: string }[] = [
  { file: /^(apps|packages)\/[^/]+\/tsconfig\.json$/, target: 'tsconfig.base.json' },
  // The hub serves the built web app. It never imports it.
  { file: /^apps\/hub\/src\/main\.ts$/, target: 'apps/web/dist' },
];

const notSource = /(^|\/)node_modules\/|^apps\/web\/dist\/|\.md$/;
const betweenPaths = /[\s'"`()<>{},;:!=|]+/;

export async function findProblems(root: string): Promise<Problem[]> {
  const problems: Problem[] = [];
  const files = await Array.fromAsync(
    new Bun.Glob('{apps,packages}/*/**').scan({ cwd: root, dot: true }),
  );
  for (const file of files.filter((path) => !notSource.test(path)).sort()) {
    const text = await Bun.file(posix.join(root, file)).text();
    for (const reference of new Set(text.split(betweenPaths))) {
      const reason = whyRefused(file, reference);
      if (reason) problems.push({ file, reference, reason });
    }
  }
  return problems;
}

function whyRefused(file: string, reference: string): string | undefined {
  const folder = file.split('/').slice(0, 2).join('/');

  if (reference.split('/').includes('..')) {
    const target = posix.join(posix.dirname(file), reference).replace(/\/$/, '');
    const isInside = target === folder || target.startsWith(`${folder}/`);
    if (!isInside && !isExempt(file, target)) return `it leads out of ${folder}`;
  }

  const named = /(?:^|\/)@eng\/([^/?#]+)(\/.*)?/.exec(reference);
  // A manifest declares packages. What the code then does with them is checked where it does it.
  if (!named || file === `${folder}/package.json`) return undefined;
  const [, name, deeper] = named;
  if (deeper) return 'other packages are only used through their index.ts';
  const allowed = [folder, ...(mayImport[folder] ?? [])];
  if (usesFakesInTests.includes(folder) && new RegExp(testFile).test(file)) allowed.push(testing);
  return allowed.some((path) => path.endsWith(`/${name}`))
    ? undefined
    : `${folder} may not use this package`;
}

function isExempt(file: string, target: string): boolean {
  return exemptions.some((exemption) => exemption.file.test(file) && exemption.target === target);
}

if (import.meta.main) {
  const problems = await findProblems(fileURLToPath(new URL('..', import.meta.url)));
  for (const { file, reference, reason } of problems) {
    process.stderr.write(`${file}: "${reference}" is refused, ${reason}\n`);
  }
  if (problems.length > 0) process.exit(1);
}
