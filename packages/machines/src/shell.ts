import type { Command } from '@eng/core';

/** One word for a remote shell, whatever is in it. The only place that writes shell syntax. */
export function quoteForShell(word: string): string {
  if (word.includes('\0')) throw new Error('A null byte can not be part of a command');
  // Quotes and backslashes stand outside the quotes, where sh, bash, zsh and fish agree on them.
  return `'${word.replaceAll(/['\\]/g, (character) => `'\\${character}'`)}'`;
}

/** Changes to a folder, sets the environment, and becomes the program. */
const start = 'cd -- "$1" && shift && exec env "$@"';

/** What to run for a command, from the home folder. */
export function toArguments({ program, args = [], env = {}, folder = '.' }: Command): string[] {
  const variables = Object.entries(env).map(([name, value]) => `${name}=${value}`);
  return ['/bin/sh', '-c', start, 'sh', folder, ...variables, program, ...args];
}

/** SSH passes one string on, which the user's own shell on the machine then reads. */
export const toShellCommand = (words: readonly string[]) => words.map(quoteForShell).join(' ');

/** A script of ours. Its parameters are `$1` and so on, never part of its text. */
export function script(text: string, ...parameters: string[]): Command {
  return { program: '/bin/sh', args: ['-c', text, 'sh', ...parameters] };
}

/** How a script says that a folder does not exist. */
export const noFolderExit = 90;

/** For scripts: goes to the folder in `$1`, which the user named. */
export const findFolder = `
case "$1" in
  "~") folder=$HOME ;;
  "~/"*) folder=$HOME/\${1#"~/"} ;;
  /*) folder=$1 ;;
  *) folder=$HOME/$1 ;;
esac
cd -- "$folder" 2>/dev/null || exit ${noFolderExit}
`;
