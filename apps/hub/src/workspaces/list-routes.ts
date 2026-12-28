import { changeWorkspaceRoute, createWorkspaceRoute, listWorkspacesRoute } from '@eng/contracts';
import {
  changeWorkspace,
  createWorkspace,
  done,
  listWorkspaces,
  type WorkspaceContexts,
  type WorkspaceRepository,
} from '@eng/core';
import type { Hono } from 'hono';
import { addRoute } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';

/** The list of workspaces itself, which is the hub's and not any workspace's. */
export function addWorkspaceListRoutes(
  app: Hono<HubEnv>,
  stores: { workspaces: WorkspaceRepository; contexts: WorkspaceContexts },
): void {
  addRoute(app, listWorkspacesRoute, () => done({ workspaces: listWorkspaces(stores) }));
  addRoute(app, createWorkspaceRoute, ({ body }) => createWorkspace(stores, body));
  addRoute(app, changeWorkspaceRoute, ({ params, body }) =>
    changeWorkspace(stores, params.workspaceId, body),
  );
}
