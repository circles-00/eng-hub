import {
  type ConnectionService,
  connectionAddressSchema,
  connectionEmailSchema,
  connectionLabelSchema,
  connectionServices,
  connectionTokenSchema,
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

interface AddConnectionDialogProps {
  workspace: Workspace;
  onClose: () => void;
}

function schemaFor(service: ConnectionService) {
  const optionalText = z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : undefined));
  return z
    .object({
      label: connectionLabelSchema,
      address: optionalText.pipe(connectionAddressSchema.optional()),
      email: optionalText.pipe(connectionEmailSchema.optional()),
      token: connectionTokenSchema,
    })
    .superRefine((values, ctx) => {
      if (service === 'jira') {
        if (!values.address) {
          ctx.addIssue({
            code: 'custom',
            path: ['address'],
            message: 'Enter the Jira site address.',
          });
        }
        if (!values.email) {
          ctx.addIssue({
            code: 'custom',
            path: ['email'],
            message: 'Enter the email address of the Jira account.',
          });
        }
      } else if (service === 'redmine' && !values.address) {
        ctx.addIssue({
          code: 'custom',
          path: ['address'],
          message: 'Enter the Redmine site address.',
        });
      }
    });
}

export function AddConnectionDialog({ workspace, onClose }: AddConnectionDialogProps) {
  const [service, setService] = useState<ConnectionService>('github');
  const [address, setAddress] = useState('');
  const save = useHubMutation(saveConnectionRoute, onClose);
  const { errors, onSubmit } = useForm(schemaFor(service), (values) => {
    const body = {
      service,
      label: values.label,
      token: values.token,
      ...('address' in values && values.address ? { address: values.address } : {}),
      ...('email' in values && values.email ? { email: values.email } : {}),
    };
    save.mutate({ params: { workspaceId: workspace.id }, body });
  });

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
          hint={
            service === 'jira'
              ? 'How you recognise this Jira site, such as Acme Jira.'
              : service === 'redmine'
                ? 'How you recognise this Redmine site, such as Company Redmine.'
                : 'How you recognise it, such as the account name.'
          }
          error={errors.label}
          autoComplete="off"
        />
        {service === 'redmine' && (
          <TextField
            label="Site address"
            name="address"
            placeholder="https://redmine.example.com"
            hint="Your Redmine site address."
            error={errors.address}
            autoComplete="url"
            onChange={(event) => setAddress(event.target.value)}
          />
        )}
        {service === 'jira' && (
          <>
            <TextField
              label="Site address"
              name="address"
              placeholder="https://acme.atlassian.net"
              hint="Your Jira Cloud site address."
              error={errors.address}
              autoComplete="url"
            />
            <TextField
              label="Account email"
              name="email"
              type="email"
              placeholder="you@acme.com"
              hint="The email address of the Atlassian account that owns the API token."
              error={errors.email}
              autoComplete="email"
            />
          </>
        )}
        {service === 'gitlab' && (
          <TextField
            label="Site address (optional)"
            name="address"
            placeholder="https://gitlab.example.com"
            hint="Leave empty for gitlab.com."
            error={errors.address}
            autoComplete="url"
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
