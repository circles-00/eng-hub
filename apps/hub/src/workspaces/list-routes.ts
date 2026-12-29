import {
  changeWorkspaceRoute,
  createWorkspaceRoute,
  exportWorkspaceRoute,
  importWorkspaceRoute,
  listWorkspacesRoute,
  readBackupProblemRoute,
} from '@eng/contracts';
import {
  type Clock,
  changeWorkspace,
  createWorkspace,
  done,
  exportWorkspace,
  importWorkspace,
  listWorkspaces,
  refused,
  type WorkspaceContexts,
  type WorkspaceRepository,
} from '@eng/core';
import type { Hono } from 'hono';
import type { BackupProblem } from '../backup-scheduler';
import { addRoute } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';
import { workspaceRoute } from './workspace-route';

/** The list of workspaces itself, which is the hub's and not any workspace's. */
export function addWorkspaceListRoutes(
  app: Hono<HubEnv>,
  {
    backupProblem,
    ...stores
  }: {
    workspaces: WorkspaceRepository;
    contexts: WorkspaceContexts;
    backupProblem: () => BackupProblem;
  },
): void {
  addRoute(app, listWorkspacesRoute, () => done({ workspaces: listWorkspaces(stores) }));
  addRoute(app, createWorkspaceRoute, ({ body }) => createWorkspace(stores, body));
  addRoute(app, importWorkspaceRoute, ({ body }) => importWorkspace(stores, body));
  addRoute(app, changeWorkspaceRoute, ({ params, body }) =>
    changeWorkspace(stores, params.workspaceId, body),
  );
  addRoute(app, readBackupProblemRoute, () => {
    const problem = backupProblem();
    if (problem?.kind !== 'without') return done({ problem });
    const names = problem.ids.map((id) => stores.workspaces.find(id)?.name ?? id);
    return done({ problem: { kind: 'without' as const, workspaces: names } });
  });
}

export function exportRoutes(stores: { workspaces: WorkspaceRepository; clock: Clock }) {
  return [
    workspaceRoute(exportWorkspaceRoute, (workspace) => {
      const meta = stores.workspaces.find(workspace.id);
      if (!meta) return refused('not_found', 'This workspace does not exist.');
      return done(exportWorkspace(workspace, meta, stores.clock));
    }),
  ];
}
