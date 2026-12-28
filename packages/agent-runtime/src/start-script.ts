import type { AgentHost, AgentLaunch } from '@eng/core';
import { agentProgram } from './program';

/**
 * Ours, and never the user's own. Agents are only continued by the hub, because herdr would do it
 * without the workspace's rules. Nothing rings or shows on the machine's own screen.
 */
const config = `onboarding = false

[session]
resume_agents_on_restore = false

[update]
version_check = false

[ui.toast]
delivery = "off"

[ui.toast.clipboard]
enabled = false

[ui.sound]
enabled = false
`;

export const exits = { noFolder: 90, noRunner: 91, noClaude: 92 };

const emptyMcp = '{"mcpServers":{}}\n';

/**
 * Makes sure that the session's server runs and the workspace's empty MCP config exists, and
 * prints the home folder, where Claude is, and whether the machine has the conversation.
 *
 * The server must outlive the connection and the hub, so it leaves their process group and, where
 * systemd stops a whole service at once, their service. Its path is the one of the user's own
 * shell, because agents need the same programs as the user.
 */
const script = `
herdr=$1 session=$2 workspace_folder=$HOME/$3 config=$4 mcp=$5 folder=$6 claude_folder=$7 conversation=$8
config_folder="$workspace_folder/runner"
mcp_file="$workspace_folder/empty-mcp.json"
[ -d "$folder" ] || exit ${exits.noFolder}
command -v "$herdr" >/dev/null 2>&1 || exit ${exits.noRunner}
unset HERDR_SOCKET_PATH HERDR_SESSION
export HERDR_CONFIG_PATH="$config_folder/config.toml"

(
  umask 077
  mkdir -p "$workspace_folder"
  tmp=$(mktemp "$workspace_folder/empty-mcp.XXXXXX")
  printf '%s' "$mcp" >"$tmp"
  mv -f "$tmp" "$mcp_file"
) || exit 1

list=$(mktemp) || exit 1
"\${SHELL:-/bin/sh}" -lic env </dev/null >"$list" 2>/dev/null &
shell=$! waited=0
while kill -0 "$shell" 2>/dev/null && [ "$waited" -lt 50 ]; do sleep 0.1; waited=$((waited + 1)); done
kill -9 "$shell" 2>/dev/null
own_path=$(sed -n 's/^PATH=//p' "$list" | tail -n 1)
rm -f "$list"
PATH=\${own_path:+$own_path:}$PATH
export PATH
claude=$(command -v claude) || exit ${exits.noClaude}

running() { "$herdr" --session "$session" status server 2>/dev/null | grep -q '^status: running'; }
if ! running; then
  (umask 077 && mkdir -p "$config_folder" && printf '%s' "$config" >"$HERDR_CONFIG_PATH") || exit 1
  export LANG="\${LANG:-C.UTF-8}"
  set -- "$herdr" --session "$session" server
  if systemd-run --user --scope --quiet true >/dev/null 2>&1; then
    set -- systemd-run --user --scope --quiet --collect "$@"
  fi
  if command -v setsid >/dev/null 2>&1; then set -- setsid "$@"; fi
  (cd / && exec nohup "$@") </dev/null >/dev/null 2>&1 &
  waited=0
  until running; do
    [ "$waited" -lt 50 ] || exit ${exits.noRunner}
    sleep 0.1
    waited=$((waited + 1))
  done
fi

has=no
for file in "$HOME/$claude_folder"/projects/*/"$conversation.jsonl"; do [ -s "$file" ] && has=yes; done
printf '%s\\n' "$HOME" "$claude" "$has"
`;

export function startCommand({ session, folder }: AgentHost, launch: AgentLaunch) {
  const claudeFolder = launch.claudeFolder ?? '.claude';
  return {
    program: '/bin/sh',
    args: [
      ...['-c', script, 'sh', agentProgram.program, session, folder, config, emptyMcp],
      ...[launch.folder, claudeFolder, launch.conversation],
    ],
  };
}
