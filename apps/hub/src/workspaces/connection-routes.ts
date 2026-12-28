import {
  checkConnectionRoute,
  listConnectionsRoute,
  removeConnectionRoute,
  replaceTokenRoute,
  saveConnectionRoute,
} from '@eng/contracts';
import {
  type Clock,
  checkConnection,
  done,
  listConnections,
  type OpenForge,
  type OpenIssueTracker,
  removeConnection,
  replaceToken,
  saveConnection,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

export const connectionRoutes = (
  openForge: OpenForge,
  openIssueTracker: OpenIssueTracker,
  clock: Clock,
) => [
  workspaceRoute(listConnectionsRoute, (workspace) =>
    done({ connections: listConnections(workspace) }),
  ),
  workspaceRoute(saveConnectionRoute, (workspace, { body }) => saveConnection(workspace, body)),
  workspaceRoute(replaceTokenRoute, (workspace, { params, body }) =>
    replaceToken(workspace, params.connectionId, body.token),
  ),
  workspaceRoute(checkConnectionRoute, (workspace, { params }) =>
    checkConnection(workspace, openForge, params.connectionId, clock, openIssueTracker),
  ),
  workspaceRoute(removeConnectionRoute, (workspace, { params }) =>
    removeConnection(workspace, params.connectionId),
  ),
];
