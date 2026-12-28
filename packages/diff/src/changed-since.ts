import type { Hunk } from './model';

/**
 * Numbers of the added lines in a diff that an earlier diff of the same file didn't have. It
 * compares the diffs themselves, so it also works after the branch was rebased.
 */
export function addedSince(earlier: Hunk[], now: Hunk[]): number[] {
  const known = new Map<string, number>();
  for (const { text } of addedLines(earlier)) known.set(text, (known.get(text) ?? 0) + 1);
  return addedLines(now)
    .filter(({ text }) => {
      const left = known.get(text) ?? 0;
      if (left > 0) known.set(text, left - 1);
      return left === 0;
    })
    .map((line) => line.new);
}

function addedLines(hunks: Hunk[]) {
  return hunks.flatMap(({ lines }) => lines.filter(({ kind }) => kind === 'added'));
}
