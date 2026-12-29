import {
  changeDefaultRuleRoute,
  findSkillsRoute,
  importSkillRoute,
  listLibraryRoute,
  sharedItemRoutes,
  switchSharedItemRoute,
  syncLibraryRoute,
  workspaceItemRoutes,
} from '@eng/contracts';
import {
  changeDefaultRule,
  createItem,
  defaultRules,
  done,
  importSkill,
  type Library,
  type LibraryServices,
  listLibrary,
  noSuchMachine,
  openWorkspace,
  readItem,
  refusedByMachine,
  removeItem,
  removeItemFile,
  saveItemFile,
  switchSharedItem,
  syncLibrary,
  type WorkspaceContexts,
  type WorkspaceRepository,
  workspaceLibrary,
} from '@eng/core';
import type { Hono } from 'hono';
import { addRoute } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';
import { workspaceRoute } from './workspace-route';

interface Stores {
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
}

/** Each workspace can use what is shared, so the log of each says what happened to it. */
function auditedByAll({ items, change }: Library, { workspaces, contexts }: Stores): Library {
  return {
    items,
    change(action, name, work) {
      change(action, name, work);
      for (const { id, archived } of workspaces.list()) {
        const opened = archived ? undefined : openWorkspace(contexts, id);
        if (opened?.ok) opened.value.audit.record(action, `${name}, shared by all workspaces`);
      }
    },
  };
}

export function libraryRoutes(services: LibraryServices & Stores) {
  const { clock, machines, shared } = services;
  const own = workspaceItemRoutes;
  return [
    workspaceRoute(listLibraryRoute, (workspace) =>
      done({
        ...listLibrary(workspace, shared),
        defaults: defaultRules(workspace, shared, null),
      }),
    ),
    workspaceRoute(own.create, (workspace, { body }) =>
      createItem(workspaceLibrary(workspace), clock, body),
    ),
    workspaceRoute(own.read, (workspace, { params }) =>
      readItem(workspaceLibrary(workspace), params.itemId),
    ),
    workspaceRoute(own.saveFile, (workspace, { params, body }) =>
      saveItemFile(workspaceLibrary(workspace), clock, params.itemId, body),
    ),
    workspaceRoute(own.removeFile, (workspace, { params, query }) =>
      removeItemFile(workspaceLibrary(workspace), clock, params.itemId, query.path),
    ),
    workspaceRoute(own.remove, (workspace, { params, query }) =>
      removeItem(workspaceLibrary(workspace), params.itemId, query.basedOn),
    ),
    workspaceRoute(switchSharedItemRoute, (workspace, { body }) =>
      switchSharedItem(workspace, shared, body),
    ),
    workspaceRoute(changeDefaultRuleRoute, (workspace, { body }) =>
      changeDefaultRule(workspace, clock, body.name),
    ),
    workspaceRoute(findSkillsRoute, async (workspace, { params, query }) => {
      const machine = workspace.machines.find(params.machineId);
      if (!machine) return noSuchMachine();
      const skills = await machines.survey.skills(machine, query.folder);
      workspace.audit.record('machine_searched', `${machine.device}: ${query.folder}`);
      return skills.ok ? done({ skills: skills.value }) : refusedByMachine(skills.problem, machine);
    }),
    workspaceRoute(importSkillRoute, (workspace, { body }) =>
      importSkill(workspace, { ...services, shared: auditedByAll(shared, services) }, body),
    ),
    workspaceRoute(syncLibraryRoute, (workspace, { params }) =>
      syncLibrary(workspace, services, params.machineId),
    ),
  ];
}

/** The library that workspaces switch items on from. It is the hub's and not any workspace's. */
export function addSharedLibraryRoutes(
  app: Hono<HubEnv>,
  { clock, ...services }: Pick<LibraryServices, 'shared' | 'clock'> & Stores,
): void {
  const shared = auditedByAll(services.shared, services);
  const routes = sharedItemRoutes;
  addRoute(app, routes.create, ({ body }) => createItem(shared, clock, body));
  addRoute(app, routes.read, ({ params }) => readItem(shared, params.itemId));
  addRoute(app, routes.saveFile, ({ params, body }) =>
    saveItemFile(shared, clock, params.itemId, body),
  );
  addRoute(app, routes.removeFile, ({ params, query }) =>
    removeItemFile(shared, clock, params.itemId, query.path),
  );
  addRoute(app, routes.remove, ({ params, query }) =>
    removeItem(shared, params.itemId, query.basedOn),
  );
}
