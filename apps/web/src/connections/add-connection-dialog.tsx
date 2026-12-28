import {
  type ConnectionService,
  connectionAddressSchema,
  connectionServices,
  saveConnectionRoute,
  type Workspace,
} from '@eng/contracts';
import { Button, Dialog, Notice, Select, TextField } from '@eng/ui';
import { useState } from 'react';
import { z } from 'zod';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { serviceNames } from './services';
import { TokenField } from './token-field';
import { TokenGuide } from './token-guide';

const formId = 'add-connection';
const options = connectionServices.map((value) => ({ value, label: serviceNames[value] }));

const formSchema = saveConnectionRoute.body.omit({ service: true }).extend({
  address: z
    .string()
    .transform((address) => address.trim() || undefined)
    .pipe(connectionAddressSchema.optional())
    .optional(),
});

interface AddConnectionDialogProps {
  workspace: Workspace;
  onClose: () => void;
}

export function AddConnectionDialog({ workspace, onClose }: AddConnectionDialogProps) {
  const [service, setService] = useState<ConnectionService>('github');
  const [address, setAddress] = useState('');
  const save = useHubMutation(saveConnectionRoute, onClose);
  const { errors, onSubmit } = useForm(formSchema, (fields) =>
    save.mutate({ params: { workspaceId: workspace.id }, body: { service, ...fields } }),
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
        {service === 'gitlab' && (
          <TextField
            label="Address"
            name="address"
            hint="Only for a GitLab of your own. Leave it empty for gitlab.com."
            placeholder="https://gitlab.example.com"
            error={errors.address}
            autoComplete="off"
            inputMode="url"
            onChange={(event) => setAddress(event.target.value)}
          />
        )}
        <TokenGuide key={service} service={service} address={address} />
        <TokenField error={errors.token} />
        {save.error && <Notice kind="error" title={save.error.message} />}
      </form>
    </Dialog>
  );
}
