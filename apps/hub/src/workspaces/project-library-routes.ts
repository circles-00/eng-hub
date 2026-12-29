import {
  listProjectLibraryRoute,
  type Project,
  projectItemRoutes,
  replaceInProjectRoute,
  switchInProjectRoute,
} from '@eng/contracts';
import {
  createItem,
  defaultRules,
  done,
  type Library,
  type LibraryServices,
  listProjectLibrary,
  noSuchProject,
  projectLibrary,
  type Result,
  readItem,
  removeItem,
  removeItemFile,
  replaceInProject,
  saveItemFile,
  switchInProject,
  type WorkspaceContext,
} from '@eng/core';
import { workspaceRoute } from './workspace-route';

export function projectLibraryRoutes({ shared, clock }: Pick<LibraryServices, 'shared' | 'clock'>) {
  const own = projectItemRoutes;

  function inProject<Value>(
    workspace: WorkspaceContext,
    { projectId }: { projectId: string },
    work: (project: Project) => Result<Value>,
  ): Result<Value> {
    const project = workspace.projects.find(projectId);
    return project ? work(project) : noSuchProject();
  }
  const inLibrary = <Value>(
    workspace: WorkspaceContext,
    params: { projectId: string },
    work: (library: Library) => Result<Value>,
  ) => inProject(workspace, params, (project) => work(projectLibrary(workspace, shared, project)));

  return [
    workspaceRoute(listProjectLibraryRoute, (workspace, { params }) =>
      inProject(workspace, params, (project) =>
        done({
          ...listProjectLibrary(workspace, shared, project),
          defaults: defaultRules(workspace, shared, project.id),
        }),
      ),
    ),
    workspaceRoute(replaceInProjectRoute, (workspace, { params, body }) =>
      inProject(workspace, params, (project) =>
        replaceInProject(workspace, shared, clock, project, body),
      ),
    ),
    workspaceRoute(switchInProjectRoute, (workspace, { params, body }) =>
      inProject(workspace, params, (project) =>
        switchInProject(workspace, shared, clock, project, body),
      ),
    ),
    workspaceRoute(own.create, (workspace, { params, body }) =>
      inLibrary(workspace, params, (library) => createItem(library, clock, body)),
    ),
    workspaceRoute(own.read, (workspace, { params }) =>
      inLibrary(workspace, params, (library) => readItem(library, params.itemId)),
    ),
    workspaceRoute(own.saveFile, (workspace, { params, body }) =>
      inLibrary(workspace, params, (library) => saveItemFile(library, clock, params.itemId, body)),
    ),
    workspaceRoute(own.removeFile, (workspace, { params, query }) =>
      inLibrary(workspace, params, (library) =>
        removeItemFile(library, clock, params.itemId, query.path),
      ),
    ),
    workspaceRoute(own.remove, (workspace, { params, query }) =>
      inLibrary(workspace, params, (library) => removeItem(library, params.itemId, query.basedOn)),
    ),
  ];
}
