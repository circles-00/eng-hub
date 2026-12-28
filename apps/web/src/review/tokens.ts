import type { Span } from '@eng/diff';

/** The kinds of code that get a colour. The first one gets none. */
export const tokenKinds = ['', 'comment', 'constant', 'function', 'keyword', 'string'] as const;

/** The length and the position in `tokenKinds` of each token of a line, one after the other. */
export type Tokens = number[];

export interface Piece {
  text: string;
  kind: (typeof tokenKinds)[number];
  changed: boolean;
}

/** Cuts a line wherever its colour or its background changes. */
export function piecesOf(
  text: string,
  tokens: Tokens = [],
  changed: readonly Span[] = [],
): Piece[] {
  const pieces: Piece[] = [];
  let at = 0;
  let spanAt = 0;
  const add = (until: number, kind: Piece['kind']) => {
    while (at < until) {
      while ((changed[spanAt]?.[1] ?? Number.POSITIVE_INFINITY) <= at) spanAt += 1;
      const [start, end] = changed[spanAt] ?? [until, until];
      const isChanged = start <= at;
      const next = Math.min(until, isChanged ? end : start);
      const last = pieces.at(-1);
      if (last?.kind === kind && last.changed === isChanged) last.text += text.slice(at, next);
      else pieces.push({ text: text.slice(at, next), kind, changed: isChanged });
      at = next;
    }
  };
  for (let index = 0; index < tokens.length; index += 2) {
    const until = Math.min(text.length, at + (tokens[index] ?? 0));
    add(until, tokenKinds[tokens[index + 1] ?? 0] ?? '');
  }
  add(text.length, '');
  return pieces;
}
