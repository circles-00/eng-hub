import { conversationPath, livePath, terminalPath } from '@eng/contracts';
import { type Agents, refused } from '@eng/core';
import type { Context, Hono } from 'hono';
import type { AgentConversations } from '../agents/agent-conversations';
import type { AgentTerminals } from '../agents/agent-terminals';
import { refuse } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';
import type { SocketUse } from './live-sockets';

/**
 * Opens the sockets. The session, the origin and the workspace were checked before this, as for
 * every other request.
 */
export function addSocketRoutes(
  app: Hono<HubEnv>,
  {
    agents,
    terminals,
    conversations,
  }: { agents: Agents; terminals: AgentTerminals; conversations: AgentConversations },
): void {
  app.get(livePath, (c) => open(c));
  for (const [path, { use }] of [
    [terminalPath, terminals],
    [conversationPath, conversations],
  ] as const) {
    app.get(path, (c) => {
      const workspace = c.get('workspace');
      const agent = agents.read(workspace, c.req.param('agentId'));
      return agent.ok
        ? open(c, use(workspace, agent.value.id, c.req.query('from')))
        : refuse(c, agent.problem);
    });
  }
}

function open(c: Context<HubEnv>, use?: SocketUse): Response {
  const { tokenHash } = c.get('session');
  const data = { workspaceId: c.get('workspace').id, tokenHash, ...(use && { use }) };
  if (c.env.server?.upgrade(c.req.raw, { data })) return new Response(null);
  return refuse(c, refused('invalid', 'This address is for a WebSocket.').problem);
}
