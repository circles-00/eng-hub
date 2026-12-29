import type { AuditAction, Workspace, WorkspaceColour } from '@eng/contracts';
import { newId } from '../new-id';
import { plainLine } from '../plain-text';
import type { StoredWorkspace, WorkspaceRepository } from '../ports/hub-repositories';
import {
  type WorkspaceContext,
  type WorkspaceContexts,
  WorkspaceDamaged,
} from '../ports/workspace-context';
import { done, type Result, refused } from '../result';

interface Stores {
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
}

export function listWorkspaces({ workspaces, contexts }: Stores): Workspace[] {
  return workspaces
    .list()
    .map((workspace) => ({ ...workspace, damaged: !openWorkspace(contexts, workspace.id).ok }));
}

export function openWorkspace(contexts: WorkspaceContexts, id: string): Result<WorkspaceContext> {
  try {
    return done(contexts.open(id));
  } catch (error) {
    if (!(error instanceof WorkspaceDamaged)) throw error;
    return refused(
      'internal',
      `The data of this workspace is missing or damaged. Restore the folder workspaces/${id} in the hub's data folder from a copy.`,
    );
  }
}

export function createWorkspace(
  { workspaces, contexts }: Stores,
  { name: wanted, colour }: { name: string; colour: WorkspaceColour },
): Result<Workspace> {
  const name = plainLine(wanted);
  if (!name) return noName();
  if (isTaken(workspaces, name)) return nameTaken(name);
  const workspace: StoredWorkspace = { id: newId(), name, colour, archived: false };
  // Storage first: a workspace in the list must always be one that opens.
  contexts.create(workspace.id).audit.record('workspace_created', name);
  workspaces.add(workspace);
  return done({ ...workspace, damaged: false });
}

export function changeWorkspace(
  { workspaces, contexts }: Stores,
  id: string,
  change: {
    name?: string | undefined;
    colour?: WorkspaceColour | undefined;
    archived?: boolean | undefined;
  },
): Result<Workspace> {
  const before = workspaces.find(id);
  if (!before) return refused('not_found', 'This workspace does not exist.');
  if (before.archived && change.archived !== false) return workspaceArchived();
  const after: StoredWorkspace = {
    id,
    name: change.name === undefined ? before.name : plainLine(change.name),
    colour: change.colour ?? before.colour,
    archived: change.archived ?? before.archived,
  };
  if (!after.name) return noName();
  if (isTaken(workspaces, after.name, id)) return nameTaken(after.name);

  const opened = openWorkspace(contexts, id);
  if (!opened.ok) return opened;
  if (after.archived && opened.value.agents.list().some(({ phase }) => phase !== 'stopped')) {
    return refused(
      'conflict',
      'Agents still run in this workspace, and an archived one can only be read. Stop them first.',
    );
  }
  workspaces.update(after);
  for (const [action, subject] of changesBetween(before, after)) {
    opened.value.audit.record(action, subject);
  }
  return done({ ...after, damaged: false });
}

export function workspaceArchived() {
  return refused('conflict', 'This workspace is archived. Restore it before you change it.');
}

function changesBetween(before: StoredWorkspace, after: StoredWorkspace): [AuditAction, string][] {
  const changes: [AuditAction, string][] = [];
  if (after.name !== before.name) {
    changes.push(['workspace_renamed', `${before.name} to ${after.name}`]);
  }
  if (after.colour !== before.colour) {
    changes.push(['workspace_recoloured', `${before.colour} to ${after.colour}`]);
  }
  if (after.archived !== before.archived) {
    changes.push([after.archived ? 'workspace_archived' : 'workspace_restored', after.name]);
  }
  return changes;
}

export function isTaken(workspaces: WorkspaceRepository, name: string, exceptId?: string): boolean {
  return workspaces
    .list()
    .some((other) => other.id !== exceptId && other.name.toLowerCase() === name.toLowerCase());
}

export function noName() {
  return refused('invalid', 'Enter a name.');
}

export function nameTaken(name: string) {
  return refused('conflict', `You already have a workspace called ${name}.`);
}
