import { changeWorkspaceRoute, listWorkspacesRoute, type Workspace } from '@eng/contracts';
import {
  Button,
  ColourSwatch,
  Dialog,
  List,
  ListRow,
  Notice,
  PageHeader,
  Panel,
  StatusMark,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArchiveRestore, Plus, Upload } from 'lucide-react';
import { useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { useWorkspacePage } from '../shell/workspace';
import { BackupNotice } from './backup-notice';
import { ImportWorkspaceDialog } from './import-workspace-dialog';
import { NewWorkspaceForm } from './new-workspace-form';

const formId = 'new-workspace';

export function WorkspacesPage() {
  const current = useWorkspacePage('Workspaces');
  const query = useQuery(hubQuery(listWorkspacesRoute, {}));
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);

  return (
    <>
      <PageHeader title="Workspaces">
        <Button icon={Upload} onClick={() => setImporting(true)}>
          Import workspace
        </Button>
        <Button variant="main" icon={Plus} onClick={() => setCreating(true)}>
          New workspace
        </Button>
      </PageHeader>
      <BackupNotice />
      <Loaded query={query} label="Loading workspaces">
        {({ workspaces }) => {
          const active = workspaces.filter(({ archived }) => !archived);
          const archived = workspaces.filter((workspace) => workspace.archived);
          return (
            <>
              {active.length > 0 && (
                <Panel flush>
                  <List label="Workspaces">
                    {active.map(({ id, name, colour, damaged }) => (
                      <ListRow
                        key={id}
                        opener={<Link to="/w/$workspaceId" params={{ workspaceId: id }} />}
                        icon={<ColourSwatch colour={colour} />}
                        title={name}
                        meta={damaged ? <Damaged /> : id === current.id ? 'Open now' : undefined}
                      />
                    ))}
                  </List>
                </Panel>
              )}
              {archived.length > 0 && <ArchivedPanel workspaces={archived} />}
              <Dialog
                title="New workspace"
                open={creating}
                onOpenChange={setCreating}
                actions={
                  <>
                    <Button onClick={() => setCreating(false)}>Cancel</Button>
                    <Button variant="main" type="submit" form={formId}>
                      Create workspace
                    </Button>
                  </>
                }
              >
                <NewWorkspaceForm id={formId} existing={workspaces} />
              </Dialog>
              <ImportWorkspaceDialog
                open={importing}
                onOpenChange={setImporting}
                existing={workspaces}
              />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function Damaged() {
  return <StatusMark kind="attention">Damaged</StatusMark>;
}

function ArchivedPanel({ workspaces }: { workspaces: Workspace[] }) {
  const restore = useHubMutation(changeWorkspaceRoute);
  const restoring = restore.isPending ? restore.variables.params.workspaceId : undefined;
  return (
    <>
      {restore.error && <Notice kind="error" title={restore.error.message} />}
      <Panel title="Archived" flush>
        <List label="Archived workspaces">
          {workspaces.map(({ id, name, colour, damaged }) => (
            <ListRow
              key={id}
              icon={<ColourSwatch colour={colour} />}
              title={name}
              meta={damaged && <Damaged />}
              action={
                !damaged && (
                  <Button
                    icon={ArchiveRestore}
                    aria-label={`Restore ${name}`}
                    pending={restoring === id}
                    onClick={() =>
                      restore.mutate({ params: { workspaceId: id }, body: { archived: false } })
                    }
                  >
                    Restore
                  </Button>
                )
              }
            />
          ))}
        </List>
      </Panel>
    </>
  );
}
