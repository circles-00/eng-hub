import { addProjectRoute, type Connection } from '@eng/contracts';
import { Button, Dialog, Notice, Select, TextField } from '@eng/ui';
import { useState } from 'react';
import { z } from 'zod';
import { serviceNames } from '../connections/services';
import { slowMs, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';

const formId = 'add-project';
const { repository, baseBranch } = addProjectRoute.body.shape;
const formSchema = z.object({
  repository,
  baseBranch: z
    .string()
    .transform((branch) => branch.trim() || undefined)
    .pipe(baseBranch),
});

type ForgeConnection = Connection & { service: 'github' | 'gitlab' };

export function isForge(connection: Connection): connection is ForgeConnection {
  return connection.service !== 'jira';
}

interface AddProjectDialogProps {
  workspaceId: string;
  /** Those to GitHub and GitLab. At least one. */
  connections: ForgeConnection[];
  onClose: () => void;
}

export function AddProjectDialog({ workspaceId, connections, onClose }: AddProjectDialogProps) {
  const [connectionId, setConnectionId] = useState(connections[0]?.id ?? '');
  const service = connections.find(({ id }) => id === connectionId)?.service;
  const add = useHubMutation(addProjectRoute, onClose, slowMs);
  const { errors, onSubmit } = useForm(formSchema, (fields) =>
    add.mutate({ params: { workspaceId }, body: { connectionId, ...fields } }),
  );

  return (
    <Dialog
      title="Add project"
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="main" type="submit" form={formId} pending={add.isPending}>
            Add project
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
        <Select
          label="Connection"
          options={connections.map((connection) => ({
            value: connection.id,
            label: `${connection.label} (${serviceNames[connection.service]})`,
          }))}
          value={connectionId}
          onChange={setConnectionId}
        />
        <TextField
          label="Repository"
          name="repository"
          placeholder={service === 'gitlab' ? 'group/subgroup/name' : 'owner/name'}
          error={errors.repository}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <TextField
          label="Base branch"
          name="baseBranch"
          hint="Leave it empty for the repository's own."
          error={errors.baseBranch}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        {add.error && <Notice kind="error" title={add.error.message} />}
      </form>
    </Dialog>
  );
}
