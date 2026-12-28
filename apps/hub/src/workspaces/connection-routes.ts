import {
  checkConnectionRoute,
  listConnectionsRoute,
  removeConnectionRoute,
  replaceTokenRoute,
  saveConnectionRoute,
} from '@eng/contracts';
import {
  checkConnection,
  done,
  listConnections,
  type OpenForge,
  removeConnection,
  replaceToken,
  saveConnection,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

export const connectionRoutes = (openForge: OpenForge) => [
  workspaceRoute(listConnectionsRoute, (workspace) =>
    done({ connections: listConnections(workspace) }),
  ),
  workspaceRoute(saveConnectionRoute, (workspace, { body }) => saveConnection(workspace, body)),
  workspaceRoute(replaceTokenRoute, (workspace, { params, body }) =>
    replaceToken(workspace, params.connectionId, body.token),
  ),
  workspaceRoute(checkConnectionRoute, (workspace, { params }) =>
    checkConnection(workspace, openForge, params.connectionId),
  ),
  workspaceRoute(removeConnectionRoute, (workspace, { params }) =>
    removeConnection(workspace, params.connectionId),
  ),
];
