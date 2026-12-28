import type { ConversationItem } from '@eng/contracts';
import { withoutOwnFolder } from '../clean-text';

export type Step = ConversationItem & { kind: 'step' };
export type FileEdit = Step['changes'][number];

const longestText = 100_000;
const longestPart = 20_000;
const longestTitle = 300;
const linesAround = 3;

/** What `hc` puts around text that comes from inside another terminal. */
const sender = /^<hc from="[^"]*">\n?([\s\S]*?)\n?<\/hc>\s*$/;

export const promptItem = (id: string, text: string): ConversationItem => ({
  id,
  kind: 'prompt',
  text: shorten(text.replace(sender, '$1'), longestText),
});

export const answerItem = (id: string, text: string): ConversationItem => ({
  id,
  kind: 'answer',
  text: shorten(text, longestText),
});

export const outputItem = (id: string, text: string): ConversationItem => ({
  id,
  kind: 'output',
  text: shorten(text, longestPart),
});

interface StepParts {
  id: string;
  title: string;
  state: Step['state'];
  input?: string | null | undefined;
  output?: string | null | undefined;
  changes?: FileEdit[];
}

export function stepItem({ id, title, state, input, output, changes = [] }: StepParts): Step {
  const isLong = (text: string | null | undefined) => (text?.length ?? 0) > longestPart;
  const patches = changes.map(({ patch, ...change }) => ({
    ...change,
    patch: isLong(patch) ? null : patch,
  }));
  return {
    id,
    kind: 'step',
    title: shorten(title.replaceAll(/\s+/g, ' ').trim(), longestTitle),
    state,
    input: input ? shorten(input, longestPart) : null,
    output: output?.trim() ? shorten(output, longestPart) : null,
    changes: patches,
    cut: isLong(input) || isLong(output) || changes.some(({ patch }) => isLong(patch)),
  };
}

function shorten(whole: string, most: number): string {
  const text = withoutOwnFolder(whole);
  return text.length > most ? `${text.slice(0, most - 1)}…` : text;
}

/** One hunk for what lies between the first and the last line that differ. */
export function patchOf(before: string, after: string): string {
  const [old, now] = [linesOf(before), linesOf(after)];
  let start = 0;
  while (start < Math.min(old.length, now.length) && old[start] === now[start]) start += 1;
  let same = 0;
  const most = Math.min(old.length, now.length) - start;
  while (same < most && old.at(-1 - same) === now.at(-1 - same)) same += 1;
  const from = Math.max(0, start - linesAround);
  const after3 = Math.min(same, linesAround);
  const count = (lines: string[]) => lines.length - same + after3 - from;
  const put = (sign: string, lines: string[]) => lines.map((line) => sign + line);
  return [
    `@@ -${old.length === 0 ? 0 : from + 1},${count(old)} +${now.length === 0 ? 0 : from + 1},${count(now)} @@`,
    ...put(' ', old.slice(from, start)),
    ...put('-', old.slice(start, old.length - same)),
    ...put('+', now.slice(start, now.length - same)),
    ...put(' ', old.slice(old.length - same, old.length - same + after3)),
  ].join('\n');
}

function linesOf(text: string): string[] {
  if (text === '') return [];
  return text.replace(/\n$/, '').split('\n');
}

/** Paths in the folder of the agent are shown from there. */
export const pathIn = (folder: string, path: string) =>
  path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path;

export type Fields = Record<string, unknown>;

export const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const textIn = (value: unknown) => (typeof value === 'string' && value ? value : null);

/** What a tool was given, when there is no better way to show it. */
export const written = (value: unknown) =>
  typeof value === 'string' ? value : JSON.stringify(value ?? null, null, 2);
