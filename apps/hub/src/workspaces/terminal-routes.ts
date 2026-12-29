import { changeTerminalsRoute, closeTerminalsRoute, readTerminalsRoute } from '@eng/contracts';
import type { Terminals } from '@eng/core';
import { workspaceRoute } from './workspace-route';

export function terminalRoutes(terminals: Terminals) {
  return [
    workspaceRoute(readTerminalsRoute, (workspace, { params }) =>
      terminals.read(workspace, params.machineId),
    ),
    workspaceRoute(changeTerminalsRoute, (workspace, { params, body }) =>
      terminals.change(workspace, params.machineId, body),
    ),
    workspaceRoute(closeTerminalsRoute, (workspace, { params, body }) =>
      terminals.close(workspace, params.machineId, body),
    ),
  ];
}
