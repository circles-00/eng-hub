import {
  createRedmineIssueRoute,
  executeRedminePullRoute,
  executeRedminePushRoute,
  listRedmineLinksRoute,
  planRedminePullRoute,
  planRedminePushRoute,
  readRedmineMetaRoute,
  resolveRedmineLinksRoute,
  saveRedmineSettingsRoute,
} from '@eng/contracts';
import {
  createRedmineIssueForTicket,
  done,
  executeRedminePull,
  executeRedminePush,
  listRedmineLinks,
  planRedminePull,
  planRedminePush,
  type RedmineServices,
  readRedmineMeta,
  resolveRedmineLinks,
  saveRedmineSettings,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

export const redmineRoutes = (services: RedmineServices) => [
  workspaceRoute(readRedmineMetaRoute, (workspace, { params }) =>
    readRedmineMeta(workspace, services, params.connectionId),
  ),
  workspaceRoute(saveRedmineSettingsRoute, (workspace, { params, body }) =>
    saveRedmineSettings(workspace, params.connectionId, body),
  ),
  workspaceRoute(listRedmineLinksRoute, (workspace) =>
    done({ links: listRedmineLinks(workspace) }),
  ),
  workspaceRoute(resolveRedmineLinksRoute, (workspace, { params, body }) =>
    resolveRedmineLinks(
      workspace,
      services,
      params.connectionId,
      body.ticketKeys,
      body.refresh ?? false,
    ),
  ),
  workspaceRoute(createRedmineIssueRoute, (workspace, { params, body }) =>
    createRedmineIssueForTicket(workspace, services, params.connectionId, body),
  ),
  workspaceRoute(planRedminePushRoute, (workspace, { params, body }) =>
    planRedminePush(workspace, services, params.connectionId, body),
  ),
  workspaceRoute(executeRedminePushRoute, (workspace, { params, body }) =>
    executeRedminePush(workspace, services, params.connectionId, body),
  ),
  workspaceRoute(planRedminePullRoute, (workspace, { params, body }) =>
    planRedminePull(workspace, services, params.connectionId, body),
  ),
  workspaceRoute(executeRedminePullRoute, (workspace, { params, body }) =>
    executeRedminePull(workspace, services.clock, params.connectionId, body.entries),
  ),
];
