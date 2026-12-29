import {
  hideChangesRoute,
  listChangesRoute,
  lookedAtChangeRoute,
  markHandledRoute,
  markViewedRoute,
  readLinesRoute,
  readPatchesRoute,
  unhideChangesRoute,
} from '@eng/contracts';
import {
  type Clock,
  done,
  hideChanges,
  lookedAtChange,
  markHandled,
  markViewed,
  type OpenForge,
  type ReviewInbox,
  readLines,
  readPatches,
  unhideChanges,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

interface ChangeServices {
  openForge: OpenForge;
  clock: Clock;
  inbox: ReviewInbox;
}

export function changeRoutes({ openForge, clock, inbox }: ChangeServices) {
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
    workspaceRoute(markHandledRoute, (workspace, { params, body }) =>
      markHandled(workspace, params.changeId, body),
    ),
    workspaceRoute(markViewedRoute, (workspace, { params, body }) =>
      markViewed(workspace, params.changeId, body),
    ),
  ];
}
