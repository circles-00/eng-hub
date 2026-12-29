import type { Command } from '@eng/core';

/** One word for a remote shell, whatever is in it. The only place that writes shell syntax. */
export function quoteForShell(word: string): string {
  if (word.includes('\0')) throw new Error('A null byte can not be part of a command');
  // Quotes and backslashes stand outside the quotes, where sh, bash, zsh and fish agree on them.
  return `'${word.replaceAll(/['\\]/g, (character) => `'\\${character}'`)}'`;
}

/** SSH starts no login shell, so programs in the user's own folders are not in its path. */
export const programFolders = `"$HOME/.local/bin" "$HOME/bin" "$HOME/.claude/local" "$HOME/.gemini/antigravity-cli/bin" \\
  "$HOME/.opencode/bin" "$HOME/.cursor/bin" "$HOME/.pi/bin" "$HOME/.cargo/bin" "$HOME/.bun/bin" \\
  "$HOME/.local/share/pnpm" "$HOME/.local/share/pnpm/bin" "$HOME/Library/pnpm" \\
  "$HOME/.volta/bin" "$HOME/.npm-global/bin" "$HOME/.yarn/bin" "$HOME/.config/yarn/global/node_modules/.bin" \\
  "$HOME/.local/share/mise/shims" "$HOME/.asdf/shims" "$HOME/.nix-profile/bin" "$HOME/go/bin" \\
  /opt/homebrew/bin /usr/local/bin /home/linuxbrew/.linuxbrew/bin /snap/bin /var/lib/flatpak/exports/bin \\
  "$HOME"/.nvm/versions/node/*/bin "$HOME"/.config/nvm/versions/node/*/bin "$HOME"/.local/share/nvm/versions/node/*/bin \\
  "$HOME"/.local/share/fnm/node-versions/*/installation/bin "$HOME"/.fnm/node-versions/*/installation/bin \\
  "$HOME/.local/share/fnm/aliases/default/bin" "$HOME/.fnm/aliases/default/bin"`;

/**
 * Over SSH on Linux, `sshd` leaves out the user's runtime directory and D-Bus session socket, so
 * tools whose sign-in lives in the desktop keyring would look signed out. Only set for the account's
 * real home folder, never a throwaway test home.
 */
const userSessionEnv = `
if [ "$(uname)" = Linux ]; then
  real_home=$(eval "printf '%s' ~$(id -un)" 2>/dev/null)
  uid=$(id -u 2>/dev/null)
  if [ -n "$uid" ] && [ "$HOME" -ef "$real_home" ] && [ -d "/run/user/$uid" ]; then
    : "\${XDG_RUNTIME_DIR:=/run/user/$uid}"
    export XDG_RUNTIME_DIR
    if [ -S "/run/user/$uid/bus" ] && [ -z "$DBUS_SESSION_BUS_ADDRESS" ]; then
      DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus"
      export DBUS_SESSION_BUS_ADDRESS
    fi
  fi
fi`;

/** Changes to a folder, sets the environment, and becomes the program. */
const start = `cd -- "$1" && shift || exit
for folder in ${programFolders}
do [ -d "$folder" ] && PATH=$PATH:$folder; done${userSessionEnv}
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
while [ "$folder" != "/" ] && [ "\${folder%/}" != "$folder" ]; do folder=\${folder%/}; done
cd -- "$folder" 2>/dev/null || exit ${noFolderExit}
`;
