export interface TextPart {
  text: string;
  isLink: boolean;
}

/** Finds web addresses in plain text. The parts joined are the text again. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let end = 0;
  for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"`]+/gi)) {
    const address = withoutSentence(match[0]);
    if (!URL.canParse(address)) continue;
    if (match.index > end) parts.push({ text: text.slice(end, match.index), isLink: false });
    parts.push({ text: address, isLink: true });
    end = match.index + address.length;
  }
  if (end < text.length) parts.push({ text: text.slice(end), isLink: false });
  return parts;
}

/** Drops what belongs to the sentence around the address, such as a full stop. */
function withoutSentence(address: string): string {
  const trimmed = address.replace(/[.,;:!?'*_]+$/, '');
  for (const [open, close] of ['()', '[]', '{}'].map((pair) => pair.split(''))) {
    if (!open || !close || !trimmed.endsWith(close)) continue;
    if (trimmed.split(close).length > trimmed.split(open).length) {
      return withoutSentence(trimmed.slice(0, -1));
    }
  }
  return trimmed;
}
