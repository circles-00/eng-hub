import type { projectItemRoutes, sharedItemRoutes, workspaceItemRoutes } from '@eng/contracts';
import { useParams } from '@tanstack/react-router';
import { useWorkspace } from '../shell/workspace';

export type ItemRoutes =
  typeof workspaceItemRoutes | typeof sharedItemRoutes | typeof projectItemRoutes;

/** What any of these routes needs, on the page of an item. */
export function useItemParams(itemId: string) {
  const { id: workspaceId } = useWorkspace();
  const { projectId = '' } = useParams({ strict: false });
  return { workspaceId, projectId, itemId };
}
