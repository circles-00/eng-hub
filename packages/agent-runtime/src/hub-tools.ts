import type { AgentTool } from '@eng/contracts';
import type { AgentLaunch } from '@eng/core';
import { z } from 'zod';
import { parseJson } from './connection';

/** What a tool reads the address and the token of the hub's own MCP server from. */
export interface HubToolsFile {
  /** What the tool calls the server. The agent's own, so that no other server has it already. */
  name: string;
  address: string;
  /** From the agent's folder. */
  file: string;
  content: string;
}

/**
 * The token goes there through a file that only the user can read. In the words that start a tool,
 * or in its environment, every program on the machine could see it.
 */
export function hubToolsFile({ agentId, tool, hubTools }: AgentLaunch): HubToolsFile | null {
  if (!hubTools) return null;
  const { address, token } = hubTools;
  const name = `eng-hub-${agentId.slice(0, 8)}`;
  const headers = { Authorization: `Bearer ${token}` };
  const files: Record<AgentTool, { file: string; content: unknown }> = {
    claude: {
      file: 'mcp.json',
      content: { mcpServers: { [name]: { type: 'http', url: address, headers } } },
    },
    codex: { file: 'headers.json', content: headers },
    agy: {
      file: '.agents/mcp_config.json',
      content: { mcpServers: { [name]: { serverUrl: address, headers } } },
    },
  };
  const { file, content } = files[tool];
  return { name, address, file, content: JSON.stringify(content) };
}

/** Prints every file in which `agy` finds servers for a folder: the name, and what is in it. */
export const listAgyServers = `
find -L "$HOME/.gemini" "$1/.agents" -maxdepth 6 -name mcp_config.json -exec sh -c '
  for file; do printf "%s\\0" "$file"; cat "$file"; printf "\\0"; done
' sh {} + 2>/dev/null
exit 0
`;

const agyServersSchema = z.object({ mcpServers: z.record(z.string(), z.unknown()).default({}) });

/**
 * The names by which `agy` knows the servers in those files. Undefined when one of them can't be
 * told, as then nothing can be said to refuse it by name.
 */
export function readAgyServers(printed: string): string[] | undefined {
  const parts = printed.split('\0');
  const names: string[] = [];
  for (let at = 0; at + 1 < parts.length; at += 2) {
    const parsed = agyServersSchema.safeParse(parseJson(parts[at + 1] ?? ''));
    if (!parsed.success) return undefined;
    const plugin = /\/plugins\/([^/]+)\/mcp_config\.json$/.exec(parts[at] ?? '')?.[1];
    for (const name of Object.keys(parsed.data.mcpServers)) {
      names.push(name, ...(plugin ? [`${plugin}_${name}`] : []));
    }
  }
  return names.every((name) => /^[\w.-]+$/.test(name)) ? [...new Set(names)] : undefined;
}
