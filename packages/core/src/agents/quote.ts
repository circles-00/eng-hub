export const oneLine = (text: string) => text.trim().replaceAll(/\s+/g, ' ');

/**
 * Claude Code reads the file that `@path` names without asking. In words of others that must not
 * happen, so an invisible character that joins words goes in front.
 */
export const quoted = (text: string) => text.replaceAll(/(?<![!-~])@/gu, '\u2060@');
