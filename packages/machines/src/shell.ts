import type { Command } from '@eng/core';

/** One word for a remote shell, whatever is in it. The only place that writes shell syntax. */
export function quoteForShell(word: string): string {
  if (word.includes('\0')) throw new Error('A null byte can not be part of a command');
  // Quotes and backslashes stand outside the quotes, where sh, bash, zsh and fish agree on them.
  return `'${word.replaceAll(/['\\]/g, (character) => `'\\${character}'`)}'`;
}

/** SSH starts no login shell, so programs in the user's own folders are not in its path. */
export const programFolders = `"$HOME/.local/bin" "$HOME/bin" "$HOME/.claude/local" "$HOME/.opencode/bin" "$HOME/.bun/bin" \\
  "$HOME/.volta/bin" "$HOME/.npm-global/bin" "$HOME/.local/share/mise/shims" "$HOME/.asdf/shims" \\
  "$HOME/.nix-profile/bin" /opt/homebrew/bin /usr/local/bin /home/linuxbrew/.linuxbrew/bin \\
  "$HOME"/.nvm/versions/node/*/bin "$HOME"/.local/share/fnm/node-versions/*/installation/bin`;

/** Changes to a folder, sets the environment, and becomes the program. */
const start = `cd -- "$1" && shift || exit
for folder in ${programFolders}
do [ -d "$folder" ] && PATH=$PATH:$folder; done
exec env "$@"`;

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
