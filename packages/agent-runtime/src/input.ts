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

/**
 * At the end of one of these the tools offer a list, and Enter would choose from that instead of
 * sending the prompt. A space closes the list.
 */
export const withoutOffer = (prompt: string) => prompt.replace(/(?:^|\s)[@$:]\S*$/, '$& ');

const squeeze = (text: string) => text.replaceAll(/\s+/g, '');
