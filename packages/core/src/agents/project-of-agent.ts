import type { Project } from '@eng/contracts';
import type { StoredAgent } from '../ports/records';
import type { WorkspaceContext } from '../ports/workspace-context';

/** Undefined when the project was removed. Older agents only say which checkout they were for. */
export function findProjectOfAgent(
  { projects }: Pick<WorkspaceContext, 'projects'>,
  { projectId, repository, machineId, checkout }: StoredAgent,
): Project | undefined {
  if (projectId !== undefined) return projects.find(projectId);
  return projects
    .list()
    .find((each) => each.repository === repository && each.checkouts[machineId] === checkout);
}
