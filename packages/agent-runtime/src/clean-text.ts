import { withoutKeys } from '@eng/contracts';
import { agentProgram } from './program';

const esc = '\u001b';
const pasteStart = `${esc}[200~`;
const pasteEnd = `${esc}[201~`;

export const asPaste = (text: string) => `${pasteStart}${withoutKeys(text)}${pasteEnd}`;

const end = `(?:\u0007|${esc}\\\\)`;
const beyondScreen = new RegExp(
  `${esc}(?:\\][^\u0007${esc}]*${end}|[PX^_][^${esc}]*${esc}\\\\|\\[[?>=]?[\\d;]*[cn]|\\[\\?u|\\[\\??[\\d;]*\\$p)`,
  'g',
);
/** The start of a sequence whose end is still to come. */
const unfinished = new RegExp(
  `${esc}(?:\\][^\u0007${esc}]*${esc}?|[PX^_][^${esc}]*${esc}?|\\[[?>=]?[\\d;:$ ]*)?$`,
);
const longestSequence = 100_000;

/**
 * Takes a stream of what a program draws, and leaves out the sequences that reach beyond the
 * screen: titles, links, the clipboard, images, and questions to the terminal, which every open
 * page would answer. Colours, text and the cursor stay.
 */
export function screenFilter(): (piece: string) => string {
  let rest = '';
  return (piece) => {
    const text = rest + piece;
    const cut = unfinished.exec(text);
    // One without an end must not hold back the rest for good.
    const isWaiting = cut !== null && text.length - cut.index < longestSequence;
    rest = isWaiting ? text.slice(cut.index) : '';
    return (
      (isWaiting ? text.slice(0, cut.index) : text)
        .replaceAll(beyondScreen, '')
        // What is left are single characters that start the same sequences.
        .replaceAll(/[\u0080-\u009f]/g, '')
        .replaceAll(new RegExp(`${esc}[\\]PX^_]`, 'g'), '')
    );
  };
}

/** Text that a command wrote for a terminal, without its colours. */
export const withoutStyle = (text: string) =>
  withoutKeys(text.replaceAll(new RegExp(`${esc}\\[[\\d;:?]*[A-Za-z]`, 'g'), ''));

/** Text that was drawn for a terminal, without what is faint there, as suggestions are. */
export function withoutFaint(drawn: string): string {
  let isFaint = false;
  let text = '';
  for (const part of drawn.split(new RegExp(`(${esc}\\[[\\d;:?]*[A-Za-z])`))) {
    const [, style] = new RegExp(`^${esc}\\[([\\d;:]*)m$`).exec(part) ?? [];
    if (style === undefined) {
      text += isFaint ? part.replaceAll(/[^\r\n]/g, '') : part;
      continue;
    }
    // The numbers of a colour mean something else.
    const codes = style.replaceAll(/[345]8[;:](?:5[;:]\d+|2(?:[;:]\d*){3})/g, '1').split(/[;:]/);
    for (const code of codes) {
      if (code === '2') isFaint = true;
      else if (code === '' || code === '0' || code === '22') isFaint = false;
    }
  }
  return withoutStyle(text);
}

/** One line for a list, from a title that the agent set. */
export const oneLine = (text: string) =>
  text
    .replaceAll(/[\p{C}\s]+/gu, ' ')
    .trim()
    .slice(0, 200);

/**
 * An attached file is in a folder of the hub, which says nothing. Earlier versions put it in one of
 * the program that keeps agents running.
 */
export const withoutOwnFolder = (text: string) => text.replaceAll(ownFolders, '');

const ownFolders = new RegExp(
  `[^\\s"'\`(]*/(?:eng-system/[^\\s"'\`/]+/attachments|${agentProgram.program}/[^\\s"'\`]*/files)/[^\\s/]+/`,
  'g',
);
