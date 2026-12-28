import type { AgentTool } from '@eng/contracts';

const rule = /^\s*[─━]{8,}/;
const markers = { claude: /^\s*([❯!])(\s|$)/, codex: /^([›!])(\s|$)/, agy: /^\s*([>!])(\s|$)/ };
/** Enough of a prompt to know it by, as a box shows only a part of a long one. */
const knownBy = 20;

/** What is in the box that a tool takes prompts from. Undefined when the screen has none. */
export function readInput(
  tool: AgentTool,
  screen: string,
): { text: string; isShell: boolean } | undefined {
  const lines = screen.split('\n').map((line) => line.trimEnd());
  const marker = markers[tool];
  // Codex draws no lines around it.
  const bottom = tool === 'codex' ? lines.length : lines.findLastIndex((line) => rule.test(line));
  const start =
    tool === 'codex'
      ? lines.findLastIndex((line) => marker.test(line))
      : lines.findLastIndex((line, at) => at < bottom && rule.test(line)) + 1;
  // With one line only, this is the first of what was said.
  if (tool !== 'codex' && start === 0) return undefined;
  const [, sign] = marker.exec(lines[start] ?? '') ?? [];
  if (!sign) return undefined;
  const box = lines.slice(start, bottom);
  const end = tool === 'codex' ? box.indexOf('') : -1;
  const text = box.slice(0, end < 0 ? undefined : end).join('\n');
  return { text: text.replace(marker, '').trim(), isShell: sign === '!' };
}

/** Whether a prompt is still in the box. The tools show a long one as a paste. */
export function holds(input: string, prompt: string): boolean {
  const [inside, wanted] = [squeeze(input), squeeze(prompt)];
  if (inside === '') return false;
  if (inside === wanted || /^\[pasted/i.test(inside)) return true;
  return (
    wanted.length >= knownBy &&
    (inside.startsWith(wanted.slice(0, knownBy)) || inside.endsWith(wanted.slice(-knownBy)))
  );
}

/** Whether `agy` still keeps something that it was sent, to read it later. */
export const isPending = (screen: string) => /^\s*▸ /m.test(screen);

/** What was written above the box since `before`, without the command itself. */
export function drawnSince(tool: AgentTool, before: string, after: string): string | null {
  const [old, now] = [before, after].map((screen) => {
    const lines = screen.split('\n').map((line) => line.trimEnd());
    const box = tool === 'codex' ? /^›( |$)/ : rule;
    let end = lines.findLastIndex((line) => box.test(line));
    if (tool !== 'codex') end = lines.findLastIndex((line, at) => at < end && rule.test(line));
    return lines.slice(0, Math.max(0, end)).filter((line) => line !== '');
  });
  if (!old || !now) return null;
  const last = old.slice(-knownLines);
  const at = last.length === 0 ? 0 : lastPlaceOf(last, now);
  if (at < 0) return null;
  const said = now
    .slice(at)
    .filter((line) => !/^[>›]?\s*\/\S+/.test(line))
    .map((line) => line.replace(/^\s*⎿\s{0,2}/, '').replace(/^• /, ''));
  return said.join('\n').trim() || null;
}

/** As many as tell one place on a screen from another. */
const knownLines = 3;

/** Right behind the last place where `part` stands in `lines`. */
function lastPlaceOf(part: readonly string[], lines: readonly string[]): number {
  for (let end = lines.length; end >= part.length; end -= 1) {
    if (Bun.deepEquals(lines.slice(end - part.length, end), part)) return end;
  }
  return -1;
}

/**
 * At the end of one of these the tools offer a list, and Enter would choose from that instead of
 * sending the prompt. A space closes the list.
 */
export const withoutOffer = (prompt: string) => prompt.replace(/(?:^|\s)[@$:]\S*$/, '$& ');

const squeeze = (text: string) => text.replaceAll(/\s+/g, '');
