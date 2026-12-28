import { useParams } from '@tanstack/react-router';
import { type WorkspaceId, workspaces } from './data';

export function useWorkspace() {
  const { workspace } = useParams({ strict: false });
  const id: WorkspaceId = workspace === 'side' ? 'side' : 'northwind';
  return { id, ...workspaces[id] };
}
