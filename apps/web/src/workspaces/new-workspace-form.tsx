import {
  createWorkspaceRoute,
  type Workspace,
  type WorkspaceColour,
  workspaceColours,
} from '@eng/contracts';
import { Notice } from '@eng/ui';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { WorkspaceFields } from './workspace-fields';

interface NewWorkspaceFormProps {
  id?: string;
  existing: readonly Workspace[];
  children?: (pending: boolean) => ReactNode;
}

/** Creates a workspace and opens it. `children` is the button, where it isn't in a dialog. */
export function NewWorkspaceForm({ id, existing, children }: NewWorkspaceFormProps) {
  const navigate = useNavigate();
  const create = useHubMutation(createWorkspaceRoute, (workspace) =>
    navigate({ to: '/w/$workspaceId', params: { workspaceId: workspace.id }, ignoreBlocker: true }),
  );
  const { errors, onSubmit } = useForm(createWorkspaceRoute.body, (body) =>
    create.mutate({ body }),
  );

  return (
    <form id={id} className={layout.form} onSubmit={onSubmit} noValidate>
      <WorkspaceFields
        initial={{ name: '', colour: unusedColour(existing) }}
        nameError={errors.name}
      />
      {create.error && <Notice kind="error" title={create.error.message} />}
      {children?.(create.isPending)}
    </form>
  );
}

function unusedColour(existing: readonly Workspace[]): WorkspaceColour {
  const used = new Set(existing.map(({ colour }) => colour));
  return workspaceColours.find((colour) => !used.has(colour)) ?? 'cobalt';
}
