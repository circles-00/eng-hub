import type { AgentTool } from '@eng/contracts';
import type { AgentLaunch } from '@eng/core';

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
  // Nothing tells `agy` to start this server and no other, so it may use none (decision 0020).
  if (!hubTools || tool === 'agy') return null;
  const { address, token } = hubTools;
  const name = `eng-hub-${agentId.slice(0, 8)}`;
  const headers = { Authorization: `Bearer ${token}` };
  const files: Record<Exclude<AgentTool, 'agy'>, { file: string; content: unknown }> = {
    claude: {
      file: 'mcp.json',
      content: { mcpServers: { [name]: { type: 'http', url: address, headers } } },
    },
    codex: { file: 'headers.json', content: headers },
  };
  const { file, content } = files[tool];
  return { name, address, file, content: JSON.stringify(content) };
}
