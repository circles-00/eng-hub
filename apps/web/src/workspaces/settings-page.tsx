import {
  changeWorkspaceRoute,
  createWorkspaceRoute,
  exportWorkspaceRoute,
  type Workspace,
} from '@eng/contracts';
import { Button, ConfirmDialog, Notice, PageHeader, Panel } from '@eng/ui';
import { useNavigate } from '@tanstack/react-router';
import { Archive, Download } from 'lucide-react';
import { useState } from 'react';
import { callHub } from '../hub/call-hub';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { useWorkspacePage } from '../shell/workspace';
import { AiReviewSettingsPanel } from './ai-review-settings-panel';
import { NotificationSettingsPanel } from './notification-settings-panel';
import { TerminalsPanel } from './terminals-panel';
import { WorkspaceFields } from './workspace-fields';

export function SettingsPage() {
  const workspace = useWorkspacePage('Settings');
  return (
    <>
      <PageHeader title="Settings" />
      {workspace.archived ? (
        <>
          <Panel>
            <p>Restore this workspace to change its name or colour.</p>
          </Panel>
          <TerminalsPanel workspace={workspace} />
        </>
      ) : (
        <>
          <NamePanel workspace={workspace} />
          <AiReviewSettingsPanel workspace={workspace} />
          <NotificationSettingsPanel workspace={workspace} />
          <TerminalsPanel workspace={workspace} />
          <ExportPanel workspace={workspace} />
          <ArchivePanel workspace={workspace} />
        </>
      )}
    </>
  );
}

function NamePanel({ workspace }: { workspace: Workspace }) {
  const change = useHubMutation(changeWorkspaceRoute);
  // The same fields and rules as for a new one.
  const { errors, onSubmit } = useForm(createWorkspaceRoute.body, (body) =>
    change.mutate({ params: { workspaceId: workspace.id }, body }),
  );

  return (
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
  );
}

function ExportPanel({ workspace: { id, name } }: { workspace: Workspace }) {
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string>();
  const [exported, setExported] = useState(false);

  async function handleExport() {
    setExporting(true);
    setError(undefined);
    setExported(false);
    try {
      const bundle = await callHub(exportWorkspaceRoute, { params: { workspaceId: id } });
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const slug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'workspace';
      const link = document.createElement('a');
      link.href = url;
      link.download = `${slug}-workspace.json`;
      link.click();
      URL.revokeObjectURL(url);
      setExported(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not export the workspace.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <Panel title="Export">
      <p>
        Downloads one JSON file with this workspace&apos;s projects, machines, rules, skills, AI
        review settings, time entries and notes. Tokens and credentials are never included.
      </p>
      {error && <Notice kind="error" title={error} />}
      {exported && <Notice kind="info" title="Workspace exported without credentials" />}
      <div className={layout.actions}>
        <Button icon={Download} pending={exporting} onClick={handleExport}>
          Export workspace
        </Button>
      </div>
    </Panel>
  );
}

function ArchivePanel({ workspace: { id, name } }: { workspace: Workspace }) {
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
        onConfirm={() => archive.mutate({ params: { workspaceId: id }, body: { archived: true } })}
      >
        <p>It leaves the workspace menu. Nothing is deleted, and you can restore it at any time.</p>
      </ConfirmDialog>
    </Panel>
  );
}
