import {
  addMcpConnectionRoute,
  listMcpConnectionsRoute,
  removeMcpConnectionRoute,
} from '@eng/contracts';
import {
  addMcpConnection,
  type Clock,
  done,
  listMcpConnections,
  removeMcpConnection,
  type UserQuestions,
} from '@eng/core';
import type { McpAddresses } from '../mcp/addresses';
import { workspaceRoute } from './workspace-route';

export const mcpRoutes = ({
  clock,
  mcpAddresses,
  questions,
}: {
  clock: Clock;
  questions: UserQuestions;
  mcpAddresses: () => McpAddresses;
}) => [
  workspaceRoute(listMcpConnectionsRoute, (workspace) => {
    const { here, elsewhere } = mcpAddresses();
    return done({
      connections: listMcpConnections(workspace),
      address: elsewhere ?? here,
      reachesMachines: elsewhere !== null,
    });
  }),
  workspaceRoute(addMcpConnectionRoute, (workspace, { body }) =>
    addMcpConnection(workspace, clock, body.name),
  ),
  workspaceRoute(removeMcpConnectionRoute, (workspace, { params }) => {
    const removed = removeMcpConnection(workspace, params.mcpConnectionId);
    questions.endOrphans(workspace);
    return removed;
  }),
];
