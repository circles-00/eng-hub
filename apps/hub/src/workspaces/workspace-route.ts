import type { RouteContract } from '@eng/contracts';
import {
  openWorkspace,
  refused,
  type WorkspaceContext,
  type WorkspaceContexts,
  type WorkspaceRepository,
  workspaceArchived,
} from '@eng/core';
import type { Hono, MiddlewareHandler } from 'hono';
import { type Answer, addRoute, type RouteRequest, refuse } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';

export const workspacePath = '/api/w/:workspaceId/*';

type WorkspaceContract = RouteContract & { path: `/api/w/:workspaceId/${string}` };

/** A route inside a workspace. Its handler gets that workspace's context and nothing else. */
export function workspaceRoute<Route extends WorkspaceContract>(
  contract: Route,
  handle: (workspace: WorkspaceContext, request: RouteRequest<Route>) => Answer<Route>,
) {
  return (app: Hono<HubEnv>): void =>
    addRoute(app, contract, (request, c) => handle(c.get('workspace'), request));
}

/** Archived workspaces can only be read. */
export function enterWorkspace(stores: {
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
}): MiddlewareHandler<HubEnv, typeof workspacePath> {
  return async (c, next) => {
    const workspace = stores.workspaces.find(c.req.param('workspaceId'));
    if (!workspace) {
      return refuse(c, refused('not_found', 'This workspace does not exist.').problem);
    }
    if (workspace.archived && c.req.method !== 'GET') {
      return refuse(c, workspaceArchived().problem);
    }
    const opened = openWorkspace(stores.contexts, workspace.id);
    if (!opened.ok) return refuse(c, opened.problem);
    c.set('workspace', opened.value);
    return next();
  };
}
