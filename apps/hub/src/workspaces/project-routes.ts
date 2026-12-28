import {
  addProjectRoute,
  changeProjectRoute,
  listProjectsRoute,
  removeProjectRoute,
} from '@eng/contracts';
import { addProject, changeProject, done, type OpenForge, removeProject } from '@eng/core';
import { workspaceRoute } from './workspace-route';

export const projectRoutes = (openForge: OpenForge) => [
  workspaceRoute(listProjectsRoute, (workspace) => done({ projects: workspace.projects.list() })),
  workspaceRoute(addProjectRoute, (workspace, { body }) => addProject(workspace, openForge, body)),
  workspaceRoute(changeProjectRoute, (workspace, { params, body }) =>
    changeProject(workspace, params.projectId, body),
  ),
  workspaceRoute(removeProjectRoute, (workspace, { params }) =>
    removeProject(workspace, params.projectId),
  ),
];
