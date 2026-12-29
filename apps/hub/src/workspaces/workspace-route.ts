import { type RouteContract, removeMcpConnectionRoute } from '@eng/contracts';
import {
  openWorkspace,
  refused,
  type WorkspaceContext,
  type WorkspaceContexts,
  type WorkspaceRepository,
  workspaceArchived,
} from '@eng/core';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import { type Answer, addRoute, type RouteRequest, refuse } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';

export const workspacePath = '/api/w/:workspaceId/*';

type WorkspaceContract = RouteContract & { path: `/api/w/:workspaceId/${string}` };

/** A route inside a workspace. Its handler gets that workspace's context and nothing else. */
export function workspaceRoute<Route extends WorkspaceContract>(
  contract: Route,
  handle: (
    workspace: WorkspaceContext,
    request: RouteRequest<Route>,
    signal: AbortSignal,
  ) => Answer<Route>,
) {
  return (app: Hono<HubEnv>): void =>
    addRoute(app, contract, (request, c) => handle(c.get('workspace'), request, c.req.raw.signal));
}

/** Archived workspaces can only be read. Their tokens can still be revoked. */
export function enterWorkspace(stores: {
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
}): MiddlewareHandler<HubEnv, typeof workspacePath> {
  return async (c, next) => {
    const workspace = stores.workspaces.find(c.req.param('workspaceId'));
    if (!workspace) {
      return refuse(c, refused('not_found', 'This workspace does not exist.').problem);
    }
    if (workspace.archived && c.req.method !== 'GET' && !revokes(c)) {
      return refuse(c, workspaceArchived().problem);
    }
    const opened = openWorkspace(stores.contexts, workspace.id);
    if (!opened.ok) return refuse(c, opened.problem);
    c.set('workspace', opened.value);
    return next();
  };
}

function revokes(c: Context<HubEnv>): boolean {
  const { method, path } = removeMcpConnectionRoute;
  return matchedRoutes(c).some((route) => route.method === method && route.path === path);
}
