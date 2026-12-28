import {
  hideChangesRoute,
  listChangesRoute,
  lookedAtChangeRoute,
  markViewedRoute,
  readLinesRoute,
  readPatchesRoute,
  unhideChangesRoute,
} from '@eng/contracts';
import {
  type Clock,
  createReviewInbox,
  done,
  hideChanges,
  lookedAtChange,
  markViewed,
  type OpenForge,
  readLines,
  readPatches,
  unhideChanges,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

export function changeRoutes({ openForge, clock }: { openForge: OpenForge; clock: Clock }) {
  const inbox = createReviewInbox({ openForge, clock });
  return [
    workspaceRoute(listChangesRoute, async (workspace, { query }) =>
      done(
        await inbox.read(workspace, {
          list: query.list,
          isUrgent: query.refresh !== undefined,
          isSaved: query.saved !== undefined,
        }),
      ),
    ),
    workspaceRoute(hideChangesRoute, (workspace, { body }) =>
      hideChanges(workspace, clock, body.changeIds),
    ),
    workspaceRoute(unhideChangesRoute, (workspace, { body }) =>
      unhideChanges(workspace, body.changeIds),
    ),
    workspaceRoute(readPatchesRoute, (workspace, { params, query }) =>
      readPatches(workspace, params.changeId, { commit: query.commit, from: query.from ?? 0 }),
    ),
    workspaceRoute(readLinesRoute, (workspace, { params, query }) =>
      readLines(workspace, openForge, params.changeId, query),
    ),
    workspaceRoute(lookedAtChangeRoute, (workspace, { params, body }) =>
      lookedAtChange(workspace, clock, params.changeId, body.commit),
    ),
    workspaceRoute(markViewedRoute, (workspace, { params, body }) =>
      markViewed(workspace, params.changeId, body),
    ),
  ];
}
