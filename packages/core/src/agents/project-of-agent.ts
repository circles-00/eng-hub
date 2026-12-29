import type { Project } from '@eng/contracts';
import type { StoredAgent } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';

/** Undefined when the project was removed or the agent runs in an unlinked directory. */
export function findProjectOfAgent(
  { projects }: Pick<WorkspaceContext, 'projects'>,
  { projectId, repository, machineId, checkout }: StoredAgent,
): Project | undefined {
  if (projectId) return projects.find(projectId);
  if (projectId === null) {
    return projects.list().find((each) => each.checkouts[machineId] === checkout);
  }
  return projects
    .list()
    .find((each) => each.repository === repository && each.checkouts[machineId] === checkout);
}
