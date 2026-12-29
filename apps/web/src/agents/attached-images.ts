/** Only what the hub shows as a picture. Anything else is a file. */
const imageExtension = /\.(png|jpe?g|gif|webp)$/i;

export const isImagePath = (path: string) => imageExtension.test(path.trim());

const extensionForType: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
};

/** Extracts pasted files from a clipboard event, naming unnamed screenshots cleanly. */
export function clipboardFiles(data: DataTransfer | null, now = Date.now()): File[] {
  if (!data) return [];
  const raw: File[] = [];
  if (data.items && data.items.length > 0) {
    for (const item of Array.from(data.items)) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file) raw.push(file);
    }
  } else if (data.files && data.files.length > 0) {
    raw.push(...Array.from(data.files));
  }
  return raw.map((file, index) => {
    if (file.name && file.name !== 'image.png') return file;
    const ext = extensionForType[file.type] ?? 'png';
    const suffix = raw.length > 1 ? `-${index + 1}` : '';
    return new File([file], `pasted-image-${now}${suffix}.${ext}`, {
      type: file.type || 'image/png',
    });
  });
}

/** A file on the machine of the agent. A picture has the number that its token in the text has. */
export interface AttachedFile {
  number: number | null;
  path: string;
}

/** One on each line. A picture that an earlier version kept has no number but its position. */
export const readAttached = (text: string): AttachedFile[] =>
  text
    .split('\n')
    .filter(Boolean)
    .map((line, index) => {
      const [, number, path] = /^(\d+) (\/.*)$/.exec(line) ?? [];
      if (path) return { number: Number(number), path };
      return { number: isImagePath(line) ? index + 1 : null, path: line };
    });

export const writeAttached = (files: readonly AttachedFile[]) =>
  files.map(({ number, path }) => (number === null ? path : `${number} ${path}`)).join('\n');

const token = /\[Image #(\d+)\]/g;
const tokenOf = (number: number) => `[Image #${number}]`;

export const highestToken = (text: string) =>
  Math.max(0, ...[...text.matchAll(token)].map(([, number]) => Number(number)));

/** Puts them where the user types, and behind the word that this is in. */
export function addTokens(
  text: string,
  { from, to }: { from: number; to: number },
  numbers: readonly number[],
): { text: string; caret: number } {
  const isInWord = from === to && /\S$/.test(text.slice(0, from));
  const end = isInWord ? to + (/^\S*/.exec(text.slice(to))?.[0].length ?? 0) : to;
  const before = text.slice(0, isInWord ? end : from);
  const after = text.slice(end).replace(/^ /, '');
  const space = before === '' || /\s$/.test(before) ? '' : ' ';
  const start = `${before}${space}${numbers.map(tokenOf).join(' ')} `;
  return { text: start + after, caret: start.length };
}

/** Also the space behind it. All other text stays as it was typed. */
export function removeToken(text: string, number: number) {
  const from = text.indexOf(tokenOf(number));
  if (from < 0) return { text, from: 0, length: 0 };
  const end = from + tokenOf(number).length;
  const length = end - from + (text[end] === ' ' ? 1 : 0);
  return { text: text.slice(0, from) + text.slice(from + length), from, length };
}

/** Only the tokens with a higher number. */
export const tokensAfter = (text: string, last: number) =>
  [...text.matchAll(token)]
    .filter(([, number]) => Number(number) > last)
    .map(([found]) => `${found} `)
    .join('');

/**
 * Expands inline `[Image #N]` tokens into `[Image #N: <remotePath>]` right where they appear in the
 * prompt, and appends any remaining unreferenced attachments under `Attached:`.
 */
export function expandInlineAttachments(text: string, files: readonly AttachedFile[]): string {
  const used = new Set<AttachedFile>();
  const expanded = text.replace(token, (match, raw: string) => {
    const file = files.find(({ number }) => number === Number(raw));
    if (!file) return match;
    used.add(file);
    return `[Image #${raw}: ${file.path}]`;
  });
  const rest = files.filter((file) => !used.has(file)).map(({ path }) => path);
  return [expanded, rest.length > 0 && `Attached:\n${rest.join('\n')}`]
    .filter(Boolean)
    .join('\n\n');
}

export type PromptSegment =
  { kind: 'text'; value: string } | { kind: 'image'; label: string; path: string };

const inlineImageToken = /\[(Image #\d+):\s*([^\]]+)\]/g;

/** Splits a user prompt into inline text/image segments plus any trailing `Attached:` files. */
export function parsePromptSegments(text: string): {
  segments: PromptSegment[];
  attachments: string[];
} {
  const { body, attachments } = splitPromptAttachments(text);
  const segments: PromptSegment[] = [];
  let last = 0;
  for (const match of body.matchAll(inlineImageToken)) {
    const start = match.index;
    if (start > last) segments.push({ kind: 'text', value: body.slice(last, start) });
    segments.push({
      kind: 'image',
      label: match[1] ?? 'Image',
      path: (match[2] ?? '').trim(),
    });
    last = start + match[0].length;
  }
  if (last < body.length) segments.push({ kind: 'text', value: body.slice(last) });
  return { segments, attachments };
}

/** Splits a user prompt into its main text and any `Attached:\n...` file lines. */
export function splitPromptAttachments(text: string): { body: string; attachments: string[] } {
  const marker = /(?:^|\n\n)Attached:\n([\s\S]+)$/;
  const match = marker.exec(text);
  if (!match) return { body: text, attachments: [] };
  const body = text.slice(0, match.index).trimEnd();
  const attachments = (match[1] ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return { body, attachments };
}
