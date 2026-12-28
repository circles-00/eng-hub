import {
  listConnectionsRoute,
  removeConnectionRoute,
  replaceTokenRoute,
  saveConnectionRoute,
} from '@eng/contracts';
import { done, listConnections, removeConnection, replaceToken, saveConnection } from '@eng/core';
import { workspaceRoute } from './workspace-route';

export const connectionRoutes = [
  workspaceRoute(listConnectionsRoute, (workspace) =>
    done({ connections: listConnections(workspace) }),
  ),
  workspaceRoute(saveConnectionRoute, (workspace, { body }) => saveConnection(workspace, body)),
  workspaceRoute(replaceTokenRoute, (workspace, { params, body }) =>
    replaceToken(workspace, params.connectionId, body.token),
  ),
  workspaceRoute(removeConnectionRoute, (workspace, { params }) =>
    removeConnection(workspace, params.connectionId),
  ),
];
