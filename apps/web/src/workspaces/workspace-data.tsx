import { Notice, PageHeader } from '@eng/ui';
import { Outlet } from '@tanstack/react-router';
import { useWorkspace } from '../shell/workspace';

/** Around the pages that show what is in the workspace, which needs its data. */
export function WorkspaceData() {
  const { id, damaged } = useWorkspace();
  if (!damaged) return <Outlet />;
  return (
    <>
      <PageHeader title="Workspace damaged" />
      <Notice kind="error" title="The data of this workspace is missing or can't be read">
        Nothing was changed or replaced. Restore the folder <code>workspaces/{id}</code> in the
        hub's data folder from a copy, then reload this page. Your other workspaces still work.
      </Notice>
    </>
  );
}
