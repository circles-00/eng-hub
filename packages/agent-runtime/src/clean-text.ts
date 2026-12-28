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

const end = `(?:\u0007|${esc}\\\\)?`;
const beyondScreen = new RegExp(`${esc}(?:\\][^\u0007${esc}]*${end}|[PX^_][^${esc}]*${end})`, 'g');

/**
 * A screen without the sequences that reach beyond it: titles, links, the clipboard, images and
 * messages to the terminal itself. Colours, text and the cursor stay.
 */
export const onlyScreen = (text: string) =>
  // What is left are single characters that start the same sequences.
  text.replaceAll(beyondScreen, '').replaceAll(/[\u0080-\u009f]/g, '');

/** One line for a list, from a title that the agent set. */
export const oneLine = (text: string) =>
  text
    .replaceAll(/[\p{C}\s]+/gu, ' ')
    .trim()
    .slice(0, 200);
