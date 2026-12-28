/** Start and end of a piece of a line, in characters. The end is not included. */
export type Span = [start: number, end: number];

export interface WordChanges {
  old: Span[];
  new: Span[];
}

const words = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
const longestLine = 1_000;
const mostComparisons = 40_000;
/** Above this share of the text, marking words is noise. */
const mostChanged = 0.6;

/**
 * Which words differ between a line and the one that replaced it. Undefined when the lines have too
 * little in common, or are too long, for that to help.
 */
export function wordChanges(oldText: string, newText: string): WordChanges | undefined {
  if (oldText.length > longestLine || newText.length > longestLine) return undefined;
  const before: string[] = oldText.match(words) ?? [];
  const after: string[] = newText.match(words) ?? [];

  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end++;
  }
  const beforeMiddle = before.slice(start, before.length - end);
  const afterMiddle = after.slice(start, after.length - end);
  if (beforeMiddle.length * afterMiddle.length > mostComparisons) return undefined;

  const kept = commonWords(beforeMiddle, afterMiddle);
  const changes = {
    old: spans(before, start, end, kept.before),
    new: spans(after, start, end, kept.after),
  };
  const changed = lengthOf(changes.old) + lengthOf(changes.new);
  const total = oldText.trim().length + newText.trim().length;
  return changed > total * mostChanged ? undefined : changes;
}

/** The longest common subsequence, as the positions it has in each list. */
function commonWords(before: string[], after: string[]) {
  const width = after.length + 1;
  const lengths = new Uint32Array((before.length + 1) * width);
  const at = (row: number, column: number) => lengths[row * width + column] ?? 0;
  for (let row = before.length - 1; row >= 0; row -= 1) {
    for (let column = after.length - 1; column >= 0; column -= 1) {
      lengths[row * width + column] =
        before[row] === after[column]
          ? at(row + 1, column + 1) + 1
          : Math.max(at(row + 1, column), at(row, column + 1));
    }
  }
  const kept = { before: new Set<number>(), after: new Set<number>() };
  let row = 0;
  let column = 0;
  while (row < before.length && column < after.length) {
    if (before[row] === after[column]) {
      kept.before.add(row++);
      kept.after.add(column++);
    } else if (at(row + 1, column) >= at(row, column + 1)) {
      row += 1;
    } else {
      column += 1;
    }
  }
  return kept;
}

function spans(all: string[], start: number, end: number, kept: Set<number>): Span[] {
  const found: Span[] = [];
  let position = 0;
  for (const [index, word] of all.entries()) {
    const next = position + word.length;
    const isChanged = index >= start && index < all.length - end && !kept.has(index - start);
    if (isChanged) {
      const last = found.at(-1);
      if (last?.[1] === position) last[1] = next;
      else found.push([position, next]);
    }
    position = next;
  }
  return found;
}

function lengthOf(list: Span[]): number {
  return list.reduce((sum, [start, end]) => sum + end - start, 0);
}
