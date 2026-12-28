import type { Project } from '@eng/contracts';
import { newId } from '../new-id';
import type { OpenForge } from '../ports/forge';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { fromForge, openAccount } from './account';

/** What can be added as a project with a connection. */
export async function listRepositories(
  workspace: WorkspaceContext,
  openForge: OpenForge,
  connectionId: string,
): Promise<Result<{ repositories: string[] }>> {
  const forge = openAccount(workspace, openForge, connectionId);
  if (!forge.ok) return forge;
  const found = await forge.value.listRepositories();
  if (!found.ok) return fromForge(found.problem);
  const added = new Set(
    workspace.projects
      .list()
      .filter((project) => project.connectionId === connectionId)
      .map(({ repository }) => repository),
  );
  return done({ repositories: found.value.filter((repository) => !added.has(repository)) });
}

export async function addProject(
  workspace: WorkspaceContext,
  openForge: OpenForge,
  wanted: { connectionId: string; repository: string; baseBranch?: string | undefined },
): Promise<Result<Project>> {
  const { connectionId, baseBranch } = wanted;
  const forge = openAccount(workspace, openForge, connectionId);
  if (!forge.ok) return forge;
  const found = await forge.value.findRepository(wanted.repository);
  if (!found.ok) return fromForge(found.problem);

  const { repository, url, defaultBranch } = found.value;
  const { projects, changeLists, audit } = workspace;
  const isAdded = projects
    .list()
    .some((other) => other.connectionId === connectionId && other.repository === repository);
  if (isAdded) return refused('conflict', `${repository} is already a project.`);
  const project: Project = {
    id: newId(),
    connectionId,
    service: forge.value.name,
    repository,
    url,
    baseBranch: baseBranch ?? defaultBranch,
    jiraKeys: [],
    checkouts: {},
  };
  workspace.atomically(() => {
    projects.save(project);
    // Its open changes have not been read yet.
    const lists = changeLists.find(connectionId);
    if (lists) changeLists.save({ ...lists, triedAt: new Date(0).toISOString() });
    audit.record('project_added', repository);
  });
  return done(project);
}

export function changeProject(
  { projects, audit, atomically }: WorkspaceContext,
  id: string,
  { baseBranch, jiraKeys }: { baseBranch?: string | undefined; jiraKeys?: string[] | undefined },
): Result<Project> {
  const before = projects.find(id);
  if (!before) return noSuchProject();
  const after = {
    ...before,
    baseBranch: baseBranch ?? before.baseBranch,
    jiraKeys: jiraKeys ?? before.jiraKeys,
  };
  const keys = after.jiraKeys.join(', ');
  const changes = [
    after.baseBranch !== before.baseBranch && `base branch ${after.baseBranch}`,
    keys !== before.jiraKeys.join(', ') && `Jira projects ${keys || 'none'}`,
  ].filter(Boolean);
  if (changes.length === 0) return done(after);
  atomically(() => {
    projects.save(after);
    audit.record('project_changed', `${before.repository}: ${changes.join(', ')}`);
  });
  return done(after);
}

/** Its changes stay when they ask for the user's review, and so do unsent comments. */
export function removeProject(
  { projects, changeLists, audit, atomically }: WorkspaceContext,
  id: string,
): Result<{ done: true }> {
  const project = projects.find(id);
  if (!project) return noSuchProject();
  atomically(() => {
    projects.remove(id);
    const lists = changeLists.find(project.connectionId);
    if (lists) {
      const { [id]: _, ...open } = lists.open;
      changeLists.save({ ...lists, open });
    }
    audit.record('project_removed', project.repository);
  });
  return done({ done: true });
}

export function noSuchProject() {
  return refused('not_found', 'This project does not exist in this workspace.');
}
