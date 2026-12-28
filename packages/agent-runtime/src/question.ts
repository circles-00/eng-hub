import type { AgentQuestion, AgentTool } from '@eng/contracts';
import { withoutOwnFolder } from './clean-text';
import { type Dialog, isUnlimited, readDialog } from './dialog';

/** Each tool points at the chosen answer with a sign of its own. */
const option = /^\s*(?:│\s*)?(?:[❯›>]\s*)?([1-9])\.\s+(\S.*?)\s*│?$/;
const chosen = /^\s*(?:│\s*)?[❯›>]\s*[1-9]\./;
const line = /^[\s─━╌╍-]*[─━╌╍]{8}[\s─━╌╍]*$/;
/** How the tools begin each entry of what came before. */
const entry = /^\s{0,4}[•●›❯>▸✔✘✗]\s/;
/** The key that does the same in the terminal. */
const keyBehind = / \((?:[a-z]|esc|shift\+tab)\)$/;
/** Codex notes each answer above the next question, and nothing else tells the two apart. */
const answered = /^\s*[✔✗✘] You /;
const longestText = 4_000;

/** A question as it is on a screen. */
export interface ShownQuestion extends Omit<AgentQuestion, 'id'> {
  /** The answers above it. */
  answered: string[];
}

/** What a page can show and answer, and how to answer it. */
export interface OnScreen {
  shown: ShownQuestion;
  /** Null when its keys are pressed as they are. */
  dialog: Dialog | null;
}

/** Null when there is nothing over the conversation, or nothing that can be read. */
export function readOnScreen(
  tool: AgentTool | undefined,
  isAsking: boolean,
  screen: string,
): OnScreen | null {
  const question = isAsking ? readQuestion(screen) : null;
  if (question) {
    const options = question.options.filter((option) => !isUnlimited(option));
    const leftOut = question.options.filter(isUnlimited).map(({ label }) => label);
    return { shown: { ...question, options, leftOut }, dialog: null };
  }
  const dialog = tool ? readDialog(tool, screen) : null;
  if (!dialog) return null;
  const options = dialog.options.flatMap(({ opensMore, ...option }, index) =>
    isUnlimited(option) ? [] : [{ key: `${optionKey}${index}`, ...option }],
  );
  const { text, leftOut } = dialog;
  const actions = dialog.actions.map(({ key, label }) => ({ key, label }));
  const kind = isAsking ? 'question' : 'screen';
  return { shown: { kind, text, options, actions, leftOut, answered: [] }, dialog };
}

const optionKey = 'option-';

/** The option of a dialog that a key stands for. */
export const optionAt = (key: string) =>
  key.startsWith(optionKey) ? Number(key.slice(optionKey.length)) : undefined;

/**
 * Reads a question with numbered answers from the end of a screen. Null when there is none, so
 * that the user answers it in the terminal.
 */
function readQuestion(screen: string): ShownQuestion | null {
  const lines = screen.split('\n').map((text) => text.trimEnd());
  // The last list that counts up from 1. Text above it may hold others.
  const first = lines.findLastIndex((text) => option.exec(text)?.[1] === '1');
  if (first < 0) return null;
  const options: AgentQuestion['options'] = [];
  for (const text of lines.slice(first)) {
    const [, key, label] = option.exec(text) ?? [];
    const last = options.at(-1);
    if (key && label && Number(key) === options.length + 1) {
      options.push({ key, label, detail: null, isCurrent: false });
    } else if (text === '' || line.test(text) || !/^\s{3,}/.test(text)) break;
    // A long answer goes on in the next line.
    else if (last) last.label += ` ${text.trim()}`;
  }
  for (const each of options) each.label = each.label.replace(keyBehind, '');
  if (options.length < 2 || !lines.slice(first).some((text) => chosen.test(text))) return null;

  const above = lines.slice(0, first);
  const rule = above.findLastIndex((text) => /^\s*─{8,}\s*$/.test(text));
  // Codex draws no line above its question.
  const start = rule < 0 ? above.findLastIndex((text) => entry.test(text)) : rule;
  const text = withoutOwnFolder(
    above
      .slice(start + 1)
      .filter((each) => !line.test(each))
      .join('\n'),
  )
    .replaceAll(/\n{3,}/g, '\n\n')
    .trim()
    .slice(-longestText);
  return {
    ...{ kind: 'question', text, options, actions: [], leftOut: [] },
    answered: above.filter((each) => answered.test(each)),
  };
}
