import {
  findReviewToolsRoute,
  listReviewModelsRoute,
  readReviewSettingsRoute,
  reviewToolSchema,
  saveReviewSettingsRoute,
} from '@eng/contracts';
import {
  done,
  findReviewTools,
  listReviewModels,
  type ReviewToolServices,
  readReviewSettings,
  refused,
  saveReviewSettings,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

export function reviewToolRoutes(services: ReviewToolServices) {
  return [
    workspaceRoute(readReviewSettingsRoute, (workspace) => done(readReviewSettings(workspace))),
    workspaceRoute(saveReviewSettingsRoute, (workspace, { body }) =>
      saveReviewSettings(workspace, body),
    ),
    workspaceRoute(findReviewToolsRoute, (workspace, { params }) =>
      findReviewTools(workspace, services, params.machineId),
    ),
    workspaceRoute(listReviewModelsRoute, (workspace, { params }) => {
      const tool = reviewToolSchema.safeParse(params.tool);
      if (!tool.success) return refused('not_found', 'The hub knows no such tool.');
      return listReviewModels(workspace, services, params.machineId, tool.data);
    }),
  ];
}
