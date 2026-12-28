import type { AuditAction, Workspace, WorkspaceColour } from '@eng/contracts';
import { newId } from '../new-id';
import type { WorkspaceRepository } from '../ports/hub-repositories';
import type { WorkspaceContexts } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';

interface Stores {
  workspaces: WorkspaceRepository;
  contexts: WorkspaceContexts;
}

export function createWorkspace(
  { workspaces, contexts }: Stores,
  { name, colour }: { name: string; colour: WorkspaceColour },
): Result<Workspace> {
  if (isTaken(workspaces, name)) return nameTaken(name);
  const workspace: Workspace = { id: newId(), name, colour, archived: false };
  // Storage first: a workspace in the list must always be one that opens.
  contexts.open(workspace.id).audit.record('workspace_created', name);
  workspaces.add(workspace);
  return done(workspace);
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
  const after: Workspace = {
    id,
    name: change.name ?? before.name,
    colour: change.colour ?? before.colour,
    archived: change.archived ?? before.archived,
  };
  if (isTaken(workspaces, after.name, id)) return nameTaken(after.name);

  const { audit } = contexts.open(id);
  workspaces.update(after);
  for (const [action, subject] of changesBetween(before, after)) audit.record(action, subject);
  return done(after);
}

function changesBetween(before: Workspace, after: Workspace): [AuditAction, string][] {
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

function isTaken(workspaces: WorkspaceRepository, name: string, exceptId?: string): boolean {
  return workspaces
    .list()
    .some((other) => other.id !== exceptId && other.name.toLowerCase() === name.toLowerCase());
}

function nameTaken(name: string) {
  return refused('conflict', `You already have a workspace called ${name}.`);
}
