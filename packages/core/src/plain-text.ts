/** Turns the text around, so that it reads as something else than it is. */
const directions = /[\p{Bidi_Control}]/gu;

/** For words that a program sent: nothing in them acts on the page or the notification. */
export const plainText = (text: string): string =>
  text
    .replaceAll(/\r\n?|[\u2028\u2029]/g, '\n')
    .replaceAll(/(?![\n\t])\p{Cc}/gu, '')
    .replaceAll(directions, '')
    .trim();

/** On one line, as a name or a button shows it. */
export const plainLine = (text: string): string => plainText(text).replaceAll(/\s+/g, ' ');
