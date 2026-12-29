import {
  readToolUsageRoute,
  refreshToolUsageRoute,
  saveToolUsageSettingsRoute,
} from '@eng/contracts';
import {
  done,
  readToolUsage,
  refreshToolUsage,
  saveToolUsageSettings,
  type ToolUsageServices,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

export function toolUsageRoutes(services: ToolUsageServices) {
  return [
    workspaceRoute(readToolUsageRoute, (workspace) => done(readToolUsage(workspace, services))),
    workspaceRoute(refreshToolUsageRoute, (workspace, { body }) =>
      refreshToolUsage(workspace, services, body),
    ),
    workspaceRoute(saveToolUsageSettingsRoute, (workspace, { body }) =>
      saveToolUsageSettings(workspace, body),
    ),
  ];
}
