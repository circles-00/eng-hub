import { changeWorkspaceRoute, createWorkspaceRoute } from '@eng/contracts';
import { Button, ConfirmDialog, Notice, PageHeader, Panel } from '@eng/ui';
import { useNavigate } from '@tanstack/react-router';
import { Archive } from 'lucide-react';
import { useState } from 'react';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { useWorkspacePage } from '../shell/workspace';
import { WorkspaceFields } from './workspace-fields';

export function SettingsPage() {
  const workspace = useWorkspacePage('Settings');
  const params = { workspaceId: workspace.id };
  const change = useHubMutation(changeWorkspaceRoute);
  // The same fields and rules as for a new one.
  const { errors, onSubmit } = useForm(createWorkspaceRoute.body, (body) =>
    change.mutate({ params, body }),
  );

  return (
    <>
      <PageHeader title="Settings" />
      <Panel title="Name and colour">
        <form className={layout.form} onSubmit={onSubmit} noValidate>
          <WorkspaceFields initial={workspace} nameError={errors.name} />
          {change.error && <Notice kind="error" title={change.error.message} />}
          {change.isSuccess && <Notice kind="info" title="Changes saved" />}
          <Button variant="main" type="submit" pending={change.isPending}>
            Save changes
          </Button>
        </form>
      </Panel>
      {!workspace.archived && <ArchivePanel name={workspace.name} params={params} />}
    </>
  );
}

function ArchivePanel({ name, params }: { name: string; params: { workspaceId: string } }) {
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const archive = useHubMutation(changeWorkspaceRoute, () => navigate({ to: '/' }));

  return (
    <Panel title="Archive">
      <p>
        Takes this workspace out of the workspace menu. Its data and connections are kept, and you
        can restore it under Workspaces.
      </p>
      <div className={layout.actions}>
        <Button
          variant="danger"
          icon={Archive}
          onClick={() => {
            archive.reset();
            setAsking(true);
          }}
        >
          Archive workspace
        </Button>
      </div>
      <ConfirmDialog
        title={`Archive ${name}?`}
        open={asking}
        onOpenChange={setAsking}
        confirm={{ label: 'Archive workspace', icon: Archive, danger: true }}
        pending={archive.isPending}
        problem={archive.error?.message}
        onConfirm={() => archive.mutate({ params, body: { archived: true } })}
      >
        <p>It leaves the workspace menu. Nothing is deleted, and you can restore it at any time.</p>
      </ConfirmDialog>
    </Panel>
  );
}
