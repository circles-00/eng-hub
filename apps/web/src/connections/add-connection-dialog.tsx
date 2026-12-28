import {
  type ConnectionService,
  connectionServices,
  saveConnectionRoute,
  type Workspace,
} from '@eng/contracts';
import { Button, Dialog, Notice, Select, TextField } from '@eng/ui';
import { useState } from 'react';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { serviceNames } from './services';
import { TokenField } from './token-field';

const formId = 'add-connection';
const options = connectionServices.map((value) => ({ value, label: serviceNames[value] }));

interface AddConnectionDialogProps {
  workspace: Workspace;
  onClose: () => void;
}

export function AddConnectionDialog({ workspace, onClose }: AddConnectionDialogProps) {
  const [service, setService] = useState<ConnectionService>('github');
  const save = useHubMutation(saveConnectionRoute, onClose);
  const { errors, onSubmit } = useForm(
    saveConnectionRoute.body.omit({ service: true }),
    ({ label, token }) =>
      save.mutate({ params: { workspaceId: workspace.id }, body: { service, label, token } }),
  );

  return (
    <Dialog
      title="Add connection"
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="main" type="submit" form={formId} pending={save.isPending}>
            Save connection
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
        <Select label="Service" options={options} value={service} onChange={setService} />
        <TextField
          label="Label"
          name="label"
          hint="How you recognise it, such as the account name."
          error={errors.label}
          autoComplete="off"
        />
        <TokenField error={errors.token} />
        {save.error && <Notice kind="error" title={save.error.message} />}
      </form>
    </Dialog>
  );
}
