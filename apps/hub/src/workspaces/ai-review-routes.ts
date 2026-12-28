import {
  askFollowUpRoute,
  cancelAiReviewRoute,
  cancelFollowUpRoute,
  startAiReviewRoute,
  startBatchAiReviewsRoute,
} from '@eng/contracts';
import type { AiReviewRunner } from '@eng/core';
import { workspaceRoute } from './workspace-route';

export function aiReviewRoutes(runner: AiReviewRunner) {
  return [
    workspaceRoute(startAiReviewRoute, (workspace, { params, body }) =>
      runner.start(workspace, params.changeId, body),
    ),
    workspaceRoute(cancelAiReviewRoute, (workspace, { params }) =>
      runner.cancel(workspace, params.changeId, params.reviewId),
    ),
    workspaceRoute(startBatchAiReviewsRoute, (workspace, { body }) =>
      runner.startBatch(workspace, body.changeIds, body),
    ),
    workspaceRoute(askFollowUpRoute, (workspace, { params, body }) =>
      runner.askFollowUp(workspace, params.changeId, body),
    ),
    workspaceRoute(cancelFollowUpRoute, (workspace, { params }) =>
      runner.cancelFollowUp(workspace, params.changeId, params.threadId),
    ),
  ];
}
