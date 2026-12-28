import type { RouteContract } from '@eng/contracts';
import {
  refused,
  type WorkspaceContext,
  type WorkspaceContexts,
  type WorkspaceRepository,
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

export function openWorkspace(stores: {
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
}): MiddlewareHandler<HubEnv, typeof workspacePath> {
  return async (c, next) => {
    const workspace = stores.workspaces.find(c.req.param('workspaceId'));
    if (!workspace) {
      return refuse(c, refused('not_found', 'This workspace does not exist.').problem);
    }
    c.set('workspace', stores.contexts.open(workspace.id));
    return next();
  };
}
