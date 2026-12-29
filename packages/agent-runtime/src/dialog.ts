import type { AgentQuestion, AgentTool } from '@eng/contracts';
import { oneLine, withoutOwnFolder } from './clean-text';
import { readInput } from './input';

/** What a tool has opened over its conversation: a list to choose from, or something to read. */
export interface Dialog {
  text: string;
  options: DialogOption[];
  /** Which option Enter would take. */
  pointsAt: number;
  /** The key that takes one. */
  takes: string;
  actions: { key: string; label: string; presses: string[] }[];
  leftOut: string[];
}

type DialogOption = Omit<AgentQuestion['options'][number], 'key'> & {
  /** It leads to more of them, so it is not taken like the others. */
  opensMore?: true;
};

/** In these the agent would do anything at all without asking. */
const unlimited = /full access|bypass|dangerous|always[- ]proceed|yolo/i;
const destructive = /kill|delete|remove|archive|\bstop\b|exit|quit|logout|log out|sign out/i;

/** Claude draws some of its own with the last of these. */
const wholeRule = /^[─━▔]{20}/;
const anyRule = /^\s*[─━╌╍═]{8,}\s*$/;
const pointer = /^(\s*[❯›>]\s+)(\S.*)$/;
const numbered = /^(\d+)\.\s+/;
/** Says that there are more of them. */
const notOption = /^\s*([↑↓](\s+\d+ more)?|\[\d+-\d+ of \d+.*\])$/;
const longestText = 20_000;
/** At most as many lines as the box of Codex and what is under it take. */
const boxLines = 8;

/** Null when the tool shows its conversation, or a screen that says nothing of its keys. */
export function readDialog(tool: AgentTool, screen: string): Dialog | null {
  const lines = visibleLines(tool, screen);
  const hints: Hint[] = [];
  let isNamed = false;
  while (lines.length > 0) {
    const last = lines.at(-1) ?? '';
    const found = last.trim() === '' || anyRule.test(last) ? [] : hintsIn(last);
    if (!found) break;
    isNamed ||= /^\s*Keyboard:/.test(last);
    hints.unshift(...found);
    lines.pop();
  }
  if (!hints.some(isClosing) && !isNamed && !isChoice(hints)) return null;
  if (tool === 'claude' && readInput(tool, screen)) return null;
  const body = withoutIndent(
    lines.slice(startOf(tool, lines)).filter((line) => !/^\s*[─━]{8,}$/.test(line)),
  );
  const { options, pointsAt, from, to } = readOptions(body, tool === 'claude');
  const isMore = options.length > 0 || hints.some(({ key }) => /^(↑|↓|pgup)/.test(key));
  const rest = [...body.slice(0, from), '', ...body.slice(to)].filter(
    (line) => !/^\s*(⌕|[↑↓](\s+\d+ more)?$)/.test(line),
  );
  const takes = hints.find(({ key, does }) => key === 's' && /session/i.test(does))?.key ?? 'enter';
  // What Claude says there is of the key that is not pressed.
  const isKept = takes === 'enter' && !options[pointsAt]?.opensMore;
  const isTrue = (line: string) => isKept || !/default for new sessions/i.test(line);
  const text = withoutIndent(rest.filter(isTrue))
    .join('\n')
    .replaceAll(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '')
    .trimEnd();
  return {
    text: withoutOwnFolder(text).slice(0, longestText),
    options,
    pointsAt,
    takes,
    actions: [
      ...(isMore ? moreOf(body, options, pointsAt) : []),
      ...hints.flatMap((hint) => actionOf(hint, options.length > 0)),
      {
        key: 'esc',
        label: /back/i.test(wordsOf(hints, 'esc')) ? 'Back' : 'Close',
        presses: ['esc'],
      },
    ],
    leftOut: options.map(({ label }) => label).filter((label) => unlimited.test(label)),
  };
}

export const isUnlimited = ({ label }: Pick<DialogOption, 'label'>) => unlimited.test(label);

function visibleLines(tool: AgentTool, screen: string): string[] {
  const lines = screen.split('\n').map((line) => line.trimEnd());
  if (tool === 'agy') dropStatus(lines);
  if (tool !== 'codex') return lines;
  // It shows some beside the conversation, and some above its box.
  const isBeside = lines.slice(-3).some((line) => /│ .*\besc close/.test(line));
  const shown = isBeside ? lines.map((line) => line.replace(/^.*│ ?/, '')) : lines;
  const near = shown.filter((line) => line.trim() !== '').slice(-boxLines);
  const last = near.findLast((line) => hintsIn(line)?.some(isClosing));
  return last === undefined ? shown : shown.slice(0, shown.lastIndexOf(last) + 1);
}

/** At the end of the screen of `agy` stand its mode and model, or what Escape does now. */
function dropStatus(lines: string[]) {
  while (lines.at(-1)?.trim() === '') lines.pop();
  const last = lines.at(-1) ?? '';
  if (/^(\? for shortcuts|esc to cancel)|^\s{30}/.test(last)) lines.pop();
}

function withoutIndent(lines: readonly string[]): string[] {
  const indents = lines.filter((line) => line !== '').map((line) => line.search(/\S/));
  const least = Math.min(...indents);
  return lines.map((line) => line.slice(least));
}

/** Where a dialog begins. What is above belongs to the conversation. */
function startOf(tool: AgentTool, lines: readonly string[]): number {
  if (tool !== 'codex') return lines.findLastIndex((line) => wholeRule.test(line)) + 1;
  const entry = lines.findLastIndex(
    (line, at) =>
      /^[•■✔✗]\s/.test(line) ||
      // A prompt stands alone, and the option that it points at among others.
      (/^› (?!\d+\. )/.test(line) && !lines[at + 1]?.trim() && !lines[at - 1]?.trim()),
  );
  const header = lines.findLastIndex((line) => /^\s*>_ OpenAI Codex/.test(line));
  return Math.max(entry + 1, header < 0 ? 0 : header + 2);
}

interface Hint {
  key: string;
  does: string;
}

const hint =
  /^(esc|enter|space|(?:shift\+)?tab|ctrl\+\S+|\^\w(?: \w)?|f\d+|pgup\/pg(?:down|dn)|[a-z]|\/|left\/right|[↑↓←→](?:\/\S+)*)(?:\/(?:space|esc))?\s+(?:to\s+)?(\S.*)$/i;

/** `↑/↓ to navigate · enter to select · esc to cancel`, as each tool writes it. */
function hintsIn(line: string): Hint[] | undefined {
  const parts = line
    .trim()
    .replace(/^Keyboard:\s*/, '')
    .replace(/^Press (enter .*) or (esc .*)$/, '$1 · $2')
    .split(/\s+·\s+|\s{2,}/);
  const found = parts.map((part) => {
    const [, key, does] = hint.exec(part) ?? [];
    return key && does ? { key: key.toLowerCase(), does } : undefined;
  });
  const hints = found.filter((each) => each !== undefined);
  const isKnown = hints.some(({ key }) => /^(esc|enter|pgup|left|[↑↓←→])/.test(key));
  return hints.length === parts.length && isKnown ? hints : undefined;
}

const isClosing = ({ key, does }: Hint) => key === 'esc' && !/interrupt/i.test(does);

/** A list that can't be closed names only these. */
const isChoice = (hints: readonly Hint[]) =>
  hints.some(({ key }) => /^[↑↓]/.test(key)) && hints.some(({ key }) => key === 'enter');

const wordsOf = (hints: readonly Hint[], key: string) =>
  hints.find((each) => each.key === key)?.does ?? '';

/**
 * Finds the options around the one that the tool points at. They are lines with the same indent,
 * or, when each stands apart as in Claude, the first line of each group.
 */
function readOptions(body: readonly string[], mayStandApart: boolean) {
  const none = { options: [], pointsAt: -1, from: body.length, to: body.length };
  const at = body.findLastIndex((line) => pointer.test(line));
  const [, before = ''] = pointer.exec(body[at] ?? '') ?? [];
  if (at < 0) return none;
  const column = before.length;
  const indentOf = (line: string) => line.length - line.trimStart().length;
  const isOf = (line: string | undefined, index: number) =>
    line !== undefined && (index === at || line === '' || indentOf(line) >= column);
  let from = at;
  // What is above a box for searching is no option.
  const isSearch = (line = '') => /^\s*(⌕|type to search|search:)/i.test(line);
  while (from > 0 && isOf(body[from - 1], from - 1) && !isSearch(body[from - 1])) from -= 1;
  let to = at + 1;
  while (to < body.length && isOf(body[to], to)) to += 1;

  const groups: number[][] = [[]];
  for (let index = from; index < to; index += 1) {
    if (body[index] === '') groups.push([]);
    else groups.at(-1)?.push(index);
  }
  const filled = groups.filter((group) => group.length > 0);
  const standsApart =
    mayStandApart && filled.length > 1 && filled.every((group) => group.length <= 2);
  const isNumbered = (index: number) =>
    numbered.test((body[index] ?? '').replace(/^\s*(?:[❯›>]\s+)?/, ''));
  const firsts = isNumbered(at)
    ? filled.flat().filter(isNumbered)
    : standsApart
      ? filled.flatMap((group) => group.slice(0, 1))
      : (filled.find((group) => group.includes(at)) ?? []);
  if (isNumbered(at) || !standsApart) {
    from = firsts[0] ?? at;
    const last = firsts.at(-1) ?? at;
    to = filled.find((group) => group.includes(last))?.at(-1) ?? last;
    to += 1;
  }
  const options: DialogOption[] = [];
  let pointsAt = -1;
  for (let index = from; index < to; index += 1) {
    const line = (body[index] ?? '').replace(
      pointer,
      (_, lead, text) => ' '.repeat(lead.length) + text,
    );
    const last = options.at(-1);
    if (line.trim() === '' || notOption.test(line)) continue;
    const [, more] = /^\s*[▸▾]\s+(\S.*)$/.exec(line) ?? [];
    if (more) {
      if (index === at) pointsAt = options.length;
      options.push({ label: more, detail: null, isCurrent: false, opensMore: true });
    } else if (firsts.includes(index) && indentOf(line) === column) {
      if (index === at) pointsAt = options.length;
      options.push(optionOf(line.trim()));
    } else if (last) last.detail = `${last.detail ?? ''} ${line.trim()}`.trim();
  }
  return pointsAt < 0 ? none : { options, pointsAt, from, to };
}

/** `2. Sonnet ✔    What it is good for`. */
function optionOf(line: string): DialogOption {
  const [name = '', ...rest] = line.replace(numbered, '').split(/\s{2,}/);
  const current = /\s*(✔|\(current\))/;
  const detail = rest.join(' ');
  const isCurrent = current.test(name) || /^\(current\)$/.test(detail);
  return {
    // Some lists call the present state itself that.
    label: oneLine(name.replace(current, '')) || oneLine(name),
    detail: isCurrent && /^\(current\)$/.test(detail) ? null : oneLine(detail) || null,
    isCurrent,
  };
}

/** For what lies above and below the part that fits on the screen. */
function moreOf(body: readonly string[], options: readonly DialogOption[], pointsAt: number) {
  const isMarked = (sign: string) =>
    body.some((line) => new RegExp(`^\\s*${sign}(\\s+\\d+ more)?$`).test(line));
  const isPart = body.some((line) => /\[\d+-\d+ of \d+/.test(line));
  const step = (key: string, count: number) => Array.from({ length: count }, () => key);
  const hasNone = options.length === 0;
  return [
    ...(hasNone || isMarked('↑') || isPart
      ? [
          {
            key: 'up',
            label: 'Show what is above',
            presses: step('up', hasNone ? 10 : pointsAt + 1),
          },
        ]
      : []),
    ...(hasNone || isMarked('↓') || isPart
      ? [
          {
            key: 'down',
            label: 'Show what is below',
            presses: step('down', hasNone ? 10 : options.length - pointsAt),
          },
        ]
      : []),
  ];
}

/** Keys that need Ctrl or that take something away stay in the terminal. */
function actionOf({ key, does }: Hint, hasOptions: boolean): Dialog['actions'] {
  const label = does.charAt(0).toUpperCase() + does.slice(1);
  if (/^(←|left)/.test(key)) {
    const [less, more] = /effort|adjust/i.test(does)
      ? ['Less effort', 'More effort']
      : /change/i.test(does)
        ? ['Previous value', 'Next value']
        : ['Previous view', 'Next view'];
    return [
      { key: 'left', label: less, presses: ['left'] },
      { key: 'right', label: more, presses: ['right'] },
    ];
  }
  if (destructive.test(does)) return [];
  if (
    /^(space|tab)$/.test(key) ||
    (/^[a-z]$/.test(key) && !(hasOptions && /session/i.test(does)))
  ) {
    return [{ key, label, presses: [key] }];
  }
  return key === 'enter' && !hasOptions ? [{ key, label, presses: [key] }] : [];
}
