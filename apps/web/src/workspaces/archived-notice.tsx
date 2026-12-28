import { changeWorkspaceRoute, type Workspace } from '@eng/contracts';
import { Button, Notice } from '@eng/ui';
import { ArchiveRestore } from 'lucide-react';
import { useHubMutation } from '../hub/queries';

export function ArchivedNotice({ workspace }: { workspace: Workspace }) {
  const restore = useHubMutation(changeWorkspaceRoute);
  return (
    <Notice
      kind="info"
      title={restore.error?.message ?? 'This workspace is archived'}
      action={
        <Button
          icon={ArchiveRestore}
          pending={restore.isPending}
          onClick={() =>
            restore.mutate({ params: { workspaceId: workspace.id }, body: { archived: false } })
          }
        >
          Restore workspace
        </Button>
      }
    >
      It can only be read, and is not in the workspace menu until you restore it.
    </Notice>
  );
}
