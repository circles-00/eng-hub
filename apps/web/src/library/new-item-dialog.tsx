import {
  type LibraryKind,
  libraryKinds,
  type Project,
  projectItemRoutes,
  sharedItemRoutes,
  type Workspace,
  workspaceItemRoutes,
} from '@eng/contracts';
import { Button, Dialog, Notice, Select, TextArea, TextField } from '@eng/ui';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { kinds } from './kinds';

const formId = 'new-item';

export interface LibraryDialogProps {
  workspace: Workspace;
  /** Which library it goes to. */
  to: 'workspace' | 'shared';
  onClose: () => void;
}

interface NewItemDialogProps extends Omit<LibraryDialogProps, 'to'> {
  to: LibraryDialogProps['to'] | Project;
}

const routesFor = { workspace: workspaceItemRoutes, shared: sharedItemRoutes };

export function NewItemDialog({ workspace, to, onClose }: NewItemDialogProps) {
  const project = typeof to === 'object' ? to : undefined;
  const params = { workspaceId: workspace.id, projectId: project?.id ?? '' };
  const navigate = useNavigate();
  const [kind, setKind] = useState<LibraryKind>('rule');
  const isShared = to === 'shared';
  const create = useHubMutation(
    typeof to === 'object' ? projectItemRoutes.create : routesFor[to].create,
    ({ id }) =>
      navigate({
        to: project
          ? '/w/$workspaceId/projects/$projectId/library/$itemId'
          : isShared
            ? '/w/$workspaceId/shared-library/$itemId'
            : '/w/$workspaceId/library/$itemId',
        params: { ...params, itemId: id },
      }),
  );
  const { errors, onSubmit } = useForm(
    workspaceItemRoutes.create.body.omit({ kind: true }),
    (fields) => create.mutate({ params, body: { kind, ...fields } }),
  );

  return (
    <Dialog
      title={
        isShared ? 'Add to the shared library' : `Add to ${project?.repository ?? workspace.name}`
      }
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="main" type="submit" form={formId} pending={create.isPending}>
            Create and edit
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
        <Select
          label="Kind"
          options={libraryKinds.map((value) => ({ value, label: kinds[value].name }))}
          value={kind}
          onChange={setKind}
          hint={kinds[kind].use}
        />
        <TextField
          label="Name"
          name="name"
          placeholder="code-style"
          error={errors.name}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <TextArea
          label={kind === 'rule' ? 'The rule' : 'What it is for'}
          name="description"
          error={errors.description}
        />
        {create.error && <Notice kind="error" title={create.error.message} />}
      </form>
    </Dialog>
  );
}
