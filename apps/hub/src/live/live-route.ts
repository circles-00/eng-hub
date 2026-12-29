import { conversationPath, livePath, noticesPath, shellPath, terminalPath } from '@eng/contracts';
import { type Agents, noSuchMachine, refused, type Terminals } from '@eng/core';
import type { Context, Hono } from 'hono';
import type { AgentConversations } from '../agents/agent-conversations';
import { type ShowTerminal, terminalOfAgent, terminalOfShell } from '../agents/shown-terminals';
import { refuse } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';
import type { createOpenPages } from '../notifications/open-pages';
import type { SocketUse } from './live-sockets';

interface Options {
  agents: Agents;
  terminals: Terminals;
  showTerminal: ShowTerminal;
  conversations: AgentConversations;
  openPages: ReturnType<typeof createOpenPages>;
}

/**
 * Opens the sockets. The session, the origin and the workspace were checked before this, as for
 * every other request.
 */
export function addSocketRoutes(
  app: Hono<HubEnv>,
  { agents, terminals, showTerminal, conversations, openPages }: Options,
): void {
  app.get(noticesPath, (c) => open(c, openPages.use()));
  app.get(livePath, (c) => open(c));
  app.get(terminalPath, (c) => {
    const workspace = c.get('workspace');
    const agent = agents.read(workspace, c.req.param('agentId'));
    return agent.ok
      ? open(c, showTerminal(terminalOfAgent(agents, workspace, agent.value.id)))
      : refuse(c, agent.problem);
  });
  app.get(shellPath, (c) => {
    const workspace = c.get('workspace');
    const { machineId, shellId } = c.req.param();
    return workspace.machines.find(machineId)
      ? open(c, showTerminal(terminalOfShell(terminals, workspace, { machineId, shellId })))
      : refuse(c, noSuchMachine().problem);
  });
  app.get(conversationPath, (c) => {
    const workspace = c.get('workspace');
    const agent = agents.read(workspace, c.req.param('agentId'));
    return agent.ok
      ? open(c, conversations.use(workspace, agent.value.id, c.req.query('from')))
      : refuse(c, agent.problem);
  });
}

function open(c: Context<HubEnv>, use?: SocketUse): Response {
  const { tokenHash } = c.get('session');
  const workspaceId = c.req.param('workspaceId') ?? '';
  const data = { workspaceId, tokenHash, ...(use && { use }) };
  if (c.env.server?.upgrade(c.req.raw, { data })) return new Response(null);
  return refuse(c, refused('invalid', 'This address is for a WebSocket.').problem);
}
