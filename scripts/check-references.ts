import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mayImport, testFile, testing, unreadFolder, usesFakesInTests } from './package-boundaries';

// dependency-cruiser sees imports between modules. This sees every other way to name a file, such
// as CSS, workers and globs, by looking at the paths themselves and not at the syntax around them.

/** What a file may name although the rules refuse it: a path from the root, or a package name. */
const exemptions: readonly { file: RegExp; target: RegExp }[] = [
  { file: /^[^/]+\/[^/]+\/tsconfig\.json$/, target: /^tsconfig\.base\.json$/ },
  // The hub serves the built web app. It never imports it.
  { file: /^apps\/hub\/src\/main\.ts$/, target: /^apps\/web\/dist$/ },
  // Where the hub keeps its data unless told otherwise. Nothing there is code.
  { file: /^apps\/hub\/src\/config\.ts$/, target: /^data$/ },
  // A manifest declares packages. What the code does with them is checked in the code.
  { file: /^[^/]+\/[^/]+\/package\.json$/, target: /^@eng\/[^/]+$/ },
  // Tests need paths like '../../../etc/passwd' as input. dependency-cruiser checks their imports.
  { file: new RegExp(testFile), target: /^(?!@eng\/)/ },
];

const notSource = new RegExp(`(^|/)node_modules/|\\.md$|${unreadFolder}`);
const betweenPaths = /[\s'"`()<>{},;:!=|]+/;
const ourNames = Object.keys(mayImport).map((folder) => posix.basename(folder));
const ourPackage = new RegExp(`@eng/(${ourNames.join('|')})(?![\\w-])(/[^?#]+)?`);

export interface Problem {
  file: string;
  reference: string;
  advice: string;
}

export async function findProblems(root: string): Promise<Problem[]> {
  const problems: Problem[] = [];
  const files = await Array.fromAsync(
    new Bun.Glob('{apps,packages}/*/**').scan({ cwd: root, dot: true }),
  );
  for (const file of files.filter((path) => !notSource.test(path)).sort()) {
    const text = await Bun.file(posix.join(root, file)).text();
    for (const reference of new Set(text.split(betweenPaths))) {
      const advice = whyRefused(file, reference);
      if (advice) problems.push({ file, reference, advice });
    }
  }
  return problems;
}

function whyRefused(file: string, reference: string): string | undefined {
  const folder = file.split('/').slice(0, 2).join('/');
  const isExempt = (target: string) =>
    exemptions.some((exemption) => exemption.file.test(file) && exemption.target.test(target));

  if (reference.split('/').includes('..')) {
    const target = posix.join(posix.dirname(file), reference).replace(/\/$/, '');
    if (!`${target}/`.startsWith(`${folder}/`) && !isExempt(target)) {
      return `leads out of ${folder}. Use another package by its name. If this has to stay, add it to exemptions in scripts/check-references.ts.`;
    }
  }

  const [, name, deeper = ''] = ourPackage.exec(reference) ?? [];
  if (!name || isExempt(`@eng/${name}${deeper}`)) return undefined;
  const allowed = [folder, ...(mayImport[folder] ?? [])];
  if (usesFakesInTests.includes(folder) && new RegExp(testFile).test(file)) allowed.push(testing);
  if (!allowed.some((path) => posix.basename(path) === name)) {
    return `is not allowed in ${folder}. See mayImport in scripts/package-boundaries.ts.`;
  }
  return deeper
    ? `reaches into a package. Export it from that index.ts and use "@eng/${name}".`
    : undefined;
}

if (import.meta.main) {
  const problems = await findProblems(fileURLToPath(new URL('..', import.meta.url)));
  for (const { file, reference, advice } of problems) {
    process.stderr.write(`${file}: "${reference}" ${advice}\n`);
  }
  if (problems.length > 0) process.exit(1);
}
