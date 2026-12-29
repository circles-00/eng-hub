import {
  defaultAgentDefaults,
  type Workspace,
  type WorkspaceColour,
  type WorkspaceExport,
} from '@eng/contracts';
import { newId } from '../new-id';
import { plainLine } from '../plain-text';
import type { Clock } from '../ports/clock';
import type { StoredWorkspace, WorkspaceRepository } from '../ports/hub-repositories';
import type { WorkspaceContext, WorkspaceContexts } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { checkPlace } from './connections';
import { isTaken, nameTaken, noName } from './workspaces';

/**
 * Exports a workspace to a portable JSON object without any credentials, tokens, or private keys.
 */
export function exportWorkspace(
  workspace: WorkspaceContext,
  meta: Pick<StoredWorkspace, 'name' | 'colour'>,
  clock: Clock,
): WorkspaceExport {
  const settings = workspace.reviewSettings.find('settings');
  const agentDefaults = workspace.agentSettings.find('settings');
  const bundle: WorkspaceExport = {
    version: 1,
    exportedAt: clock.now().toISOString(),
    workspace: {
      name: meta.name,
      colour: meta.colour,
    },
    connections: workspace.connections.list().map(({ id, service, label, address, email }) => ({
      id,
      service,
      label,
      address,
      email,
    })),
    projects: workspace.projects.list(),
    machines: workspace.machines.list().map(({ id, device, system, login, ownClaude }) => ({
      id,
      device,
      system,
      login,
      ownClaude,
    })),
    library: workspace.library.list(),
    sharedItemsOn: workspace.sharedItemsOn.list().map(({ id }) => id),
    projectLibrary: workspace.projectLibrary.list(),
    reviewSettings: settings ? { tool: settings.tool, choices: settings.choices } : null,
    agentSettings: agentDefaults
      ? {
          locationMode: agentDefaults.locationMode,
          defaultDirectory: agentDefaults.defaultDirectory,
          defaultWorktree: agentDefaults.defaultWorktree,
          workMode: agentDefaults.workMode,
          prPolicy: agentDefaults.prPolicy,
          tool: agentDefaults.tool,
          choices: agentDefaults.choices,
        }
      : null,
    calendars: workspace.calendars
      .list()
      .map(({ id, provider, label, host, enabled, refreshMinutes }) => ({
        id,
        provider,
        label,
        host,
        enabled,
        refreshMinutes,
      })),
    timeEntries: workspace.timeEntries.list().map((entry) =>
      entry.startedAt !== undefined
        ? {
            id: entry.id,
            ticketKey: entry.ticketKey,
            ticketSummary: entry.ticketSummary,
            comment: entry.comment,
            site: entry.site,
            startedAt: entry.startedAt,
            // An imported hub cannot inherit a running timer from another hub.
            endedAt: entry.endedAt,
          }
        : {
            id: entry.id,
            ticketKey: entry.ticketKey,
            ticketSummary: entry.ticketSummary,
            comment: entry.comment,
            site: entry.site,
            day: entry.day,
            seconds: entry.seconds,
          },
    ),
    dayNotes: workspace.dayNotes.list(),
  };

  workspace.audit.record('workspace_exported', meta.name);
  return bundle;
}

/**
 * Creates a new workspace from an exported bundle. Connections are created without tokens so
 * the user can supply fresh credentials on the destination hub.
 */
export function importWorkspace(
  stores: { workspaces: WorkspaceRepository; contexts: WorkspaceContexts },
  input: {
    bundle: WorkspaceExport;
    name?: string | undefined;
    colour?: WorkspaceColour | undefined;
  },
): Result<Workspace> {
  const name = plainLine(input.name ?? input.bundle.workspace.name);
  const colour = input.colour ?? input.bundle.workspace.colour;

  if (!name) return noName();
  if (isTaken(stores.workspaces, name)) return nameTaken(name);

  // All of it is checked before there is a workspace, so a file that is refused leaves nothing.
  const connections = input.bundle.connections.map(withPlainLabel);
  const calendars = (input.bundle.calendars ?? []).map(withPlainLabel);
  if ([...connections, ...calendars].some(({ label }) => !label)) {
    return refused('invalid', 'A connection or calendar in this file has no name.');
  }
  for (const connection of connections) {
    const place = checkPlace(connection);
    if (!place.ok) return place;
  }

  const workspace: StoredWorkspace = {
    id: newId(),
    name,
    colour,
    archived: false,
  };

  const context = stores.contexts.create(workspace.id);
  context.atomically(() => {
    for (const connection of connections) {
      context.connections.add({ ...connection, lastCheck: null });
    }
    for (const project of input.bundle.projects) {
      context.projects.save(project);
    }
    for (const machine of input.bundle.machines) {
      context.machines.save({
        ...machine,
        check: null,
        tools: undefined,
        library: null,
      });
    }
    for (const item of input.bundle.library) {
      context.library.save(item);
    }
    for (const id of input.bundle.sharedItemsOn) {
      context.sharedItemsOn.save({ id });
    }
    for (const item of input.bundle.projectLibrary) {
      context.projectLibrary.save(item);
    }
    if (input.bundle.reviewSettings) {
      context.reviewSettings.save({ id: 'settings', ...input.bundle.reviewSettings });
    }
    if (input.bundle.agentSettings) {
      // Letting agents push is a choice of the user, and a file doesn't make it for them.
      const { prPolicy } = defaultAgentDefaults;
      context.agentSettings.save({ id: 'settings', ...input.bundle.agentSettings, prPolicy });
    }
    for (const calendar of calendars) {
      context.calendars.save({ ...calendar, username: null, lastSync: null });
    }
    for (const entry of input.bundle.timeEntries) {
      if ('startedAt' in entry) {
        // Stop any timer that was running at export time so it does not dangle.
        context.timeEntries.save({
          ...entry,
          endedAt: entry.endedAt ?? input.bundle.exportedAt,
        });
      } else {
        context.timeEntries.save(entry);
      }
    }
    for (const note of input.bundle.dayNotes) {
      context.dayNotes.save(note);
    }
    context.audit.record('workspace_imported', name);
  });

  stores.workspaces.add(workspace);
  return done({ ...workspace, damaged: false });
}

const withPlainLabel = <Item extends { label: string }>(item: Item): Item => ({
  ...item,
  label: plainLine(item.label),
});
