import { type AgentProposal, longestPrompt, type Place } from '@eng/contracts';

export const oneLine = (text: string) => text.trim().replaceAll(/\s+/g, ' ');

/**
 * Claude Code reads the file that `@path` names without asking. In words of others that must not
 * happen, so an invisible character that joins words goes in front.
 */
export const quoted = (text: string) => text.replaceAll(/(?<![!-~])@/gu, '\u2060@');

/** Words of others, set apart from those of the hub. */
export const asQuote = (text: string) => quoted(text.trim()).replaceAll(/^/gm, '> ');

export function describePlace(place: Place): string {
  if (place.kind === 'change') return 'The whole change';
  if (place.kind === 'file') return place.path;
  const { path, side, start, end } = place;
  const lines = start === end ? `line ${start}` : `lines ${start} to ${end}`;
  return `${path}, ${lines}${side === 'old' ? ' before the change' : ''}`;
}

/** Leaves room for the rules that come after it, which must never be what is cut. */
export function fitted(text: string, rules: number): Pick<AgentProposal, 'prompt' | 'note'> {
  const longest = longestPrompt - rules - 2;
  if (text.length <= longest) return { prompt: text, note: null };
  return {
    prompt: text.slice(0, longest),
    note: 'This is longer than a prompt can be, so its end is missing.',
  };
}
