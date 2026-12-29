import {
  importWorkspaceRoute,
  type Workspace,
  type WorkspaceColour,
  type WorkspaceExport,
  workspaceImportSchema,
} from '@eng/contracts';
import { Button, Dialog, Notice } from '@eng/ui';
import { useNavigate } from '@tanstack/react-router';
import { FileUp, Upload } from 'lucide-react';
import { type ChangeEvent, type FormEvent, useId, useRef, useState } from 'react';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import styles from './import-workspace-dialog.module.css';
import { WorkspaceFields } from './workspace-fields';

const formId = 'import-workspace';

export function ImportWorkspaceDialog({
  open,
  onOpenChange,
  existing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing: Workspace[];
}) {
  const navigate = useNavigate();
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string>();
  const [bundle, setBundle] = useState<WorkspaceExport>();
  const [fileError, setFileError] = useState<string>();
  const [nameError, setNameError] = useState<string>();

  const importMutation = useHubMutation(importWorkspaceRoute, (workspace) => {
    onOpenChange(false);
    navigate({
      to: '/w/$workspaceId',
      params: { workspaceId: workspace.id },
      ignoreBlocker: true,
    });
  });

  function reset() {
    setFileName(undefined);
    setBundle(undefined);
    setFileError(undefined);
    setNameError(undefined);
    if (fileInputRef.current) fileInputRef.current.value = '';
    importMutation.reset();
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setFileError(undefined);
    setNameError(undefined);
    importMutation.reset();
    const file = event.target.files?.[0];
    if (!file) {
      setFileName(undefined);
      setBundle(undefined);
      return;
    }
    setFileName(file.name);
    try {
      const text = await file.text();
      const parsed = workspaceImportSchema.safeParse(JSON.parse(text));
      if (!parsed.success) {
        setBundle(undefined);
        setFileError('This file is not a valid workspace export.');
        return;
      }
      setBundle(parsed.data);
    } catch {
      setBundle(undefined);
      setFileError('Could not read this file as JSON.');
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!bundle) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name') ?? '').trim();
    const colour = String(data.get('colour') ?? bundle.workspace.colour) as WorkspaceColour;
    if (!name) {
      setNameError('Enter a name.');
      return;
    }
    if (existing.some((other) => other.name.toLowerCase() === name.toLowerCase())) {
      setNameError(`You already have a workspace called ${name}.`);
      return;
    }
    setNameError(undefined);
    importMutation.mutate({ body: { bundle, name, colour } });
  }

  return (
    <Dialog
      title="Import workspace"
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
      actions={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            variant="main"
            icon={Upload}
            type="submit"
            form={formId}
            disabled={!bundle}
            pending={importMutation.isPending}
          >
            Import workspace
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={handleSubmit} noValidate>
        <div className={styles.fileField}>
          <label className={styles.label} htmlFor={fileInputId}>
            Export file
          </label>
          <input
            ref={fileInputRef}
            id={fileInputId}
            className={styles.hiddenInput}
            type="file"
            tabIndex={-1}
            accept="application/json,.json"
            onChange={handleFileChange}
          />
          <div className={styles.fileRow}>
            <Button icon={FileUp} onClick={() => fileInputRef.current?.click()}>
              {fileName ? 'Choose another file' : 'Choose export file'}
            </Button>
            {fileName && <span className={styles.fileName}>{fileName}</span>}
          </div>
        </div>
        {fileError && <Notice kind="error" title={fileError} />}
        {bundle && (
          <>
            <WorkspaceFields
              key={bundle.exportedAt + bundle.workspace.name}
              initial={bundle.workspace}
              nameError={nameError}
            />
            <p className={styles.summary}>
              Includes {bundle.projects.length} project(s), {bundle.library.length} rule/skill
              item(s), {bundle.machines.length} machine(s), and {bundle.connections.length}{' '}
              connection(s). Saved connections will need new tokens after import, and terminals have
              to be connected again in Settings.
            </p>
          </>
        )}
        {importMutation.error && <Notice kind="error" title={importMutation.error.message} />}
      </form>
    </Dialog>
  );
}
