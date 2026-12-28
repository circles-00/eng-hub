import { agentProgram } from './program';

const esc = '\u001b';
const pasteStart = `${esc}[200~`;
const pasteEnd = `${esc}[201~`;

/**
 * Text without anything a terminal would take for a key: no Escape, no Ctrl-C, no end of a paste.
 * Only line breaks and tabs are kept of the control characters.
 */
export const withoutKeys = (text: string) =>
  text.replaceAll(/\r\n?/g, '\n').replaceAll(/(?![\n\t])\p{Cc}/gu, '');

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

/** One line for a list, from a title that the agent set. */
export const oneLine = (text: string) =>
  text
    .replaceAll(/[\p{C}\s]+/gu, ' ')
    .trim()
    .slice(0, 200);

/** An attached file is in a folder of the program that keeps agents running, which says nothing. */
export const withoutOwnFolder = (text: string) =>
  text.replaceAll(
    new RegExp(`[^\\s"'\`(]*/${agentProgram.program}/[^\\s"'\`]*/files/[^\\s/]+/`, 'g'),
    '',
  );
