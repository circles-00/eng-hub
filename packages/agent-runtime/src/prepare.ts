import type { AgentHost, AgentLaunch, AgentProblem, AgentResult, MachineExecutor } from '@eng/core';
import { z } from 'zod';
import { parseJson } from './connection';
import { type HubToolsFile, hubToolsFile } from './hub-tools';
import { ownPath } from './own-path';
import { type Prepared, programs } from './tools';

const prepareMs = 40_000;
const listMs = 20_000;

const exits = { noFolder: 90, noTool: 92 };

const emptyMcp = '{"mcpServers":{}}\n';

/**
 * Makes sure that the workspace's empty MCP config exists, keeps what comes in as the agent's own
 * file, writes its standing rule beside that, and prints the home folder, where the tool is, the
 * path that programs are looked for on, whether Claude has the conversation, and what the library
 * says.
 */
const script = `
workspace_folder=$HOME/$1 mcp=$2 folder=$3 tool=$4 claude_folder=$5 conversation=$6 library=$HOME/$7
own_folder=$workspace_folder/mcp/$8 own_file=$9 rule=\${10}
case "$folder" in
  "~") folder=$HOME ;;
  "~/"*) folder=$HOME/\${folder#"~/"} ;;
esac
[ -d "$folder" ] || exit ${exits.noFolder}
folder=$(cd -- "$folder" && pwd) || exit ${exits.noFolder}
(
  umask 077
  mkdir -p "$workspace_folder"
  tmp=$(mktemp "$workspace_folder/empty-mcp.XXXXXX")
  printf '%s' "$mcp" >"$tmp"
  mv -f "$tmp" "$workspace_folder/empty-mcp.json"
  rm -rf "$own_folder"
  [ -z "$own_file" ] || { mkdir -p "$(dirname "$own_folder/$own_file")" && cat >"$own_folder/$own_file"; } || exit 1
  [ -z "$rule" ] || {
    mkdir -p "$own_folder" && printf '%s\\n' "$rule" >"$own_folder/AGENTS.md" &&
      { cat "$library/rules.md" 2>/dev/null; printf '\\n%s\\n' "$rule"; } >"$own_folder/rules.md"
  }
) || exit 1

${ownPath}
program=$(command -v "$tool") || exit ${exits.noTool}

has=no
for file in "$HOME/$claude_folder"/projects/*/"$conversation.jsonl"; do [ -s "$file" ] && has=yes; done
printf '%s\\n' "$HOME" "$program" "$PATH" "$has" "\${XDG_RUNTIME_DIR:-}" "\${DBUS_SESSION_BUS_ADDRESS:-}" "$folder"
cat "$library/AGENTS.md" 2>/dev/null
exit 0
`;

const serversSchema = z.array(
  z.object({
    name: z.string(),
    enabled: z.boolean(),
    transport: z.looseObject({ type: z.string() }),
  }),
);

/** Looks at what an agent needs on its machine, before it is started. */
export async function prepare(
  { run }: Pick<MachineExecutor, 'run'>,
  { machine }: AgentHost,
  launch: AgentLaunch,
): Promise<AgentResult<Prepared>> {
  const { agentId, tool, folder, workspaceFolder, library } = launch;
  const own = hubToolsFile(launch);
  const looked = await run(machine, {
    program: '/bin/sh',
    args: [
      ...['-c', script, 'sh', workspaceFolder, emptyMcp, folder, programs[tool]],
      ...[launch.claudeFolder ?? '.claude', launch.conversation ?? '-', library],
      ...[agentId, own?.file ?? '', launch.standingRule ?? ''],
    ],
    ...(own && { input: own.content }),
    timeoutMs: prepareMs,
  });
  if (!looked.ok) return failed({ kind: 'machine', problem: looked.problem });
  const { exitCode, output } = looked.value;
  if (exitCode === exits.noFolder) return failed({ kind: 'machine', problem: 'no_such_folder' });
  if (exitCode === exits.noTool) return failed({ kind: 'no_tool', tool });
  if (exitCode !== 0) return failed({ kind: 'machine', problem: 'failed' });
  const [
    home = '',
    program = '',
    path = '',
    has,
    xdgRuntime = '',
    dbusAddr = '',
    resolvedFolder = folder,
    ...rest
  ] = new TextDecoder().decode(output).split('\n');
  const prepared: Prepared = {
    program,
    path,
    home,
    resolvedFolder: resolvedFolder || folder,
    xdgRuntimeDir: xdgRuntime || null,
    dbusAddress: dbusAddr || null,
    hasConversation: tool === 'claude' ? has === 'yes' : launch.conversation !== null,
    library: `${home}/${library}`,
    ownFolder: `${home}/${workspaceFolder}/mcp/${agentId}`,
    emptyMcp: `${home}/${workspaceFolder}/empty-mcp.json`,
    claudeFolder: launch.claudeFolder && `${home}/${launch.claudeFolder}`,
    instructions: rest.join('\n').trim(),
    codexServers: '{}',
    hubTools: own && {
      name: own.name,
      file: `${home}/${workspaceFolder}/mcp/${agentId}/${own.file}`,
    },
  };
  if (tool !== 'codex') return { ok: true, value: prepared };

  /** SY-10. Codex has no switch for all but ours, so each that it knows here is switched off. */
  async function listServers(more: string[]) {
    const listed = await run(machine, {
      program: '/bin/sh',
      args: [
        ...[
          '-c',
          'cd "$1" && PATH=$2 && export PATH && shift 2 && exec "$@"',
          'sh',
          prepared.resolvedFolder,
          path,
        ],
        ...[program, '-c', trust(prepared.resolvedFolder), ...more, 'mcp', 'list', '--json'],
      ],
      timeoutMs: listMs,
    });
    if (!listed.ok || listed.value.exitCode !== 0) return undefined;
    const answer = parseJson(new TextDecoder().decode(listed.value.output));
    return serversSchema.safeParse(answer).data;
  }
  const servers = await listServers([]);
  if (!servers) return failed({ kind: 'not_isolated', tool });
  // It checks a server that is off as well, so each stays of its own kind.
  const off = servers.map(({ name, transport }) => {
    const target = transport.type === 'stdio' ? 'command="false"' : 'url="http://127.0.0.1:9"';
    return `${JSON.stringify(name)}={${target},enabled=false}`;
  });
  const ours = own && prepared.hubTools && codexServer(own, prepared.hubTools.file);
  const codexServers = `{${[...off, ...(ours ? [ours] : [])].join(',')}}`;
  const left = await listServers(['-c', `mcp_servers=${codexServers}`]);
  if (!left || left.some(({ enabled, name }) => enabled && name !== own?.name))
    return failed({ kind: 'not_isolated', tool });
  return { ok: true, value: { ...prepared, codexServers } };
}

/** It runs the command to get the headers, so that the token is not among its own words. */
function codexServer({ name, address }: HubToolsFile, file: string): string {
  const values = {
    url: address,
    http_headers_helper: `cat '${file.replaceAll("'", `'\\''`)}'`,
    // They change nothing outside of the hub, and an agent that nobody watches would wait.
    default_tools_approval_mode: 'approve',
    // A day, for the user to answer a question. Codex would otherwise stop waiting after minutes.
    tool_timeout_sec: 90_000,
  };
  const written = Object.entries(values).map(([key, value]) => `${key}=${JSON.stringify(value)}`);
  return `${JSON.stringify(name)}={${written.join(',')}}`;
}

/** Codex asks about a folder before anything else. The user chose this one in the hub. */
export const trust = (folder: string) =>
  `projects={${JSON.stringify(folder)}={trust_level="trusted"}}`;

function failed(problem: AgentProblem): { ok: false; problem: AgentProblem } {
  return { ok: false, problem };
}
