import {
  addRemarkRoute,
  changeRemarkRoute,
  continueSubmissionRoute,
  openChangeRoute,
  readPendingReviewRoute,
  removeRemarkRoute,
  stopSubmissionRoute,
  submitReviewRoute,
} from '@eng/contracts';
import {
  addRemark,
  type Clock,
  changeRemark,
  createReviewSubmitter,
  type OpenForge,
  openChange,
  readPendingReview,
  removeRemark,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

export function reviewRoutes({ openForge, clock }: { openForge: OpenForge; clock: Clock }) {
  const submitter = createReviewSubmitter({ openForge, clock });
  return [
    workspaceRoute(openChangeRoute, (workspace, { params, query }) => {
      submitter.settle(workspace, params.changeId);
      const saved = query.saved !== undefined;
      return openChange(workspace, { openForge, clock }, params.changeId, { saved });
    }),
    workspaceRoute(addRemarkRoute, (workspace, { params, body }) =>
      addRemark(workspace, clock, params.changeId, body),
    ),
    workspaceRoute(changeRemarkRoute, (workspace, { params, body }) =>
      changeRemark(workspace, params.changeId, params.remarkId, body),
    ),
    workspaceRoute(removeRemarkRoute, (workspace, { params }) =>
      removeRemark(workspace, params.changeId, params.remarkId),
    ),
    workspaceRoute(readPendingReviewRoute, (workspace, { params }) =>
      readPendingReview(workspace, params.changeId),
    ),
    workspaceRoute(submitReviewRoute, (workspace, { params, body }) =>
      submitter.submit(workspace, params.changeId, body),
    ),
    workspaceRoute(continueSubmissionRoute, (workspace, { params }) =>
      submitter.resume(workspace, params.changeId, params.submissionId, { isStopping: false }),
    ),
    workspaceRoute(stopSubmissionRoute, (workspace, { params }) =>
      submitter.resume(workspace, params.changeId, params.submissionId, { isStopping: true }),
    ),
  ];
}
