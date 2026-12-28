import { type Hunk, isOn, type Side } from './model';

const contextSize = 3;

/** Lines a remark is about, with enough of the code to find them again after new commits. */
export interface Anchor {
  side: Side;
  start: number;
  end: number;
  lines: string[];
  before: string[];
  after: string[];
}

/** Undefined when the diff doesn't show all of these lines together. */
export function createAnchor(
  hunks: Hunk[],
  side: Side,
  start: number,
  end: number,
): Anchor | undefined {
  if (end < start) return undefined;
  for (const run of runsOn(hunks, side)) {
    const from = start - run.start;
    const to = end - run.start + 1;
    if (from < 0 || to > run.lines.length) continue;
    return {
      side,
      start,
      end,
      lines: run.lines.slice(from, to),
      before: run.lines.slice(Math.max(0, from - contextSize), from),
      after: run.lines.slice(to, to + contextSize),
    };
  }
  return undefined;
}

/**
 * Finds the same code in a newer diff of the file. Undefined when it was changed, or when it is not
 * clear which of several places it is now.
 */
export function moveAnchor(anchor: Anchor, hunks: Hunk[]): Anchor | undefined {
  const { side, lines } = anchor;
  const candidates = runsOn(hunks, side).flatMap((run) =>
    positionsOf(lines, run.lines).map((from) => {
      const context =
        matches(anchor.before.toReversed(), run.lines.slice(0, from).toReversed()) +
        matches(anchor.after, run.lines.slice(from + lines.length));
      const start = run.start + from;
      return { start, context, distance: Math.abs(start - anchor.start) };
    }),
  );
  candidates.sort((a, b) => b.context - a.context || a.distance - b.distance);
  const [best, second] = candidates;
  if (!best) return undefined;
  const hadContext = anchor.before.length + anchor.after.length > 0;
  const isCertain =
    best.context > 0 ||
    best.distance === 0 ||
    (!second && (!hadContext || lines.some((line) => /\w{3}/.test(line))));
  if (!isCertain) return undefined;
  return createAnchor(hunks, side, best.start, best.start + lines.length - 1);
}

interface Run {
  start: number;
  lines: string[];
}

/** The lines each hunk shows of one side. They follow on from each other without gaps. */
function runsOn(hunks: Hunk[], side: Side): Run[] {
  return hunks.flatMap((hunk) => {
    const lines = hunk.lines.filter((line) => isOn(line, side));
    const [first] = lines;
    return first ? [{ start: first[side], lines: lines.map(({ text }) => text) }] : [];
  });
}

function positionsOf(wanted: string[], lines: string[]): number[] {
  const found: number[] = [];
  for (let from = 0; from + wanted.length <= lines.length; from += 1) {
    if (wanted.every((line, index) => line === lines[from + index])) found.push(from);
  }
  return found;
}

/** How many lines agree, from the first one on, without a difference between them. */
function matches(expected: string[], actual: string[]): number {
  const different = expected.findIndex((line, index) => line !== actual[index]);
  return different === -1 ? expected.length : different;
}
