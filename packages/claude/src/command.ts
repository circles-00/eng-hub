import type { Command } from '@eng/core';

/**
 * Runs Claude for as long as our end of its input stays open, so that it also ends when the
 * connection or the hub does. `$1` is the size of the prompt in bytes and `$2` where to keep it
 * until Claude has it open. Claude asks git about the folder it is in, and that git gets no settings
 * that could name a program of the change.
 */
const keepWhileConnected = `
umask 077
exec 3<&0
head -c "$1" <&3 >"$2" || exit 1
exec 4<"$2"
rm -f "$2"
shift 2
unset $(env | sed -n 's/^\\(GIT_[A-Z_]*\\)=.*/\\1/p')
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
"$@" <&4 3<&- 4<&- &
claude=$!
{
  read -r _
  kill "$claude"
  sleep 5
  kill -9 "$claude"
} <&3 >/dev/null 2>&1 4<&- &
watcher=$!
exec 3<&- 4<&-
wait "$claude"
code=$?
kill "$watcher" 2>/dev/null
exit "$code"
`;

interface ClaudeRun {
  program: string;
  worktree: string;
  promptFile: string;
  prompt: string;
  /** The plugin folder with the workspace's skills, agent profiles and `rules.md`. */
  library: string;
  claudeFolder: string | null;
  extra: readonly string[];
}

/**
 * The code may come from a stranger. `--restricted` keeps Claude's file tools inside the worktree
 * and the library, and ignores all settings, hooks, skills and `CLAUDE.md` files of the repository
 * and the user.
 */
export function claudeCommand(run: ClaudeRun): Command {
  const { program, worktree, promptFile, prompt, library, claudeFolder, extra } = run;
  return {
    program: '/bin/sh',
    folder: worktree,
    env: {
      CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1',
      ...(claudeFolder && { CLAUDE_CONFIG_DIR: claudeFolder }),
    },
    args: [
      ...['-c', keepWhileConnected, 'sh', String(Buffer.byteLength(prompt)), promptFile],
      ...[program, '--restricted', '-p', '--output-format', 'stream-json', '--verbose'],
      ...['--tools', 'Read,Grep,Glob,Skill', '--allowedTools', 'Skill'],
      ...['--permission-mode', 'dontAsk', '--permission-prompts', 'none'],
      ...['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--no-chrome'],
      ...['--plugin-dir', library, '--add-dir', library],
      ...['--append-system-prompt-file', `${library}/rules.md`],
      ...extra,
    ],
  };
}
