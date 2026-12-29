import {
  addProjectRoute,
  changeProjectRoute,
  findRepositoriesRoute,
  listProjectsRoute,
  listRepositoriesRoute,
  removeCheckoutRoute,
  removeProjectRoute,
  setCheckoutRoute,
} from '@eng/contracts';
import {
  addProject,
  changeProject,
  done,
  findRepositories,
  listProjects,
  listRepositories,
  type Machines,
  type OpenForge,
  removeCheckout,
  removeProject,
  setCheckout,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

export const projectRoutes = ({
  openForge,
  machines,
}: {
  openForge: OpenForge;
  machines: Machines;
}) => [
  workspaceRoute(listProjectsRoute, (workspace) => done({ projects: listProjects(workspace) })),
  workspaceRoute(listRepositoriesRoute, (workspace, { params, query }) =>
    listRepositories(workspace, openForge, params.connectionId, query.owner),
  ),
  workspaceRoute(addProjectRoute, (workspace, { body }) => addProject(workspace, openForge, body)),
  workspaceRoute(changeProjectRoute, (workspace, { params, body }) =>
    changeProject(workspace, params.projectId, body),
  ),
  workspaceRoute(removeProjectRoute, (workspace, { params }) =>
    removeProject(workspace, params.projectId),
  ),
  workspaceRoute(findRepositoriesRoute, (workspace, { params, query }) =>
    findRepositories(workspace, machines.survey, params.machineId, query.folder),
  ),
  workspaceRoute(setCheckoutRoute, (workspace, { params, body }) =>
    setCheckout(workspace, machines.survey, params, body.folder),
  ),
  workspaceRoute(removeCheckoutRoute, (workspace, { params }) => removeCheckout(workspace, params)),
];
