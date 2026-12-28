import {
  addProjectRoute,
  type Connection,
  listProjectsRoute,
  listRepositoriesRoute,
} from '@eng/contracts';
import { Button, ButtonLink, Dialog, Notice, Select, TextField } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { z } from 'zod';
import { serviceNames } from '../connections/services';
import { hubQuery, slowMs, useHubMutation } from '../hub/queries';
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
  const params = { workspaceId, connectionId };
  const found = useQuery({
    ...hubQuery(listRepositoriesRoute, { params }, slowMs),
    // Typing the name works without it.
    retry: false,
    meta: { isBackground: true },
  });
  const projects = useQuery(hubQuery(listProjectsRoute, { params: { workspaceId } }));
  const seesNothing =
    found.data?.repositories.length === 0 &&
    projects.data?.projects.every((project) => project.connectionId !== connectionId);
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
        {seesNothing && (
          <Notice
            kind="warning"
            title={`This token can't see any of your repositories`}
            action={
              <ButtonLink link={<Link to="/w/$workspaceId/connections" params={{ workspaceId }} />}>
                Go to Connections
              </ButtonLink>
            }
          >
            {service === 'github'
              ? 'On GitHub, check that the token belongs to the owner of the repositories, that you chose them under Repository access, and that your organization has approved it.'
              : 'Check that you are a member of the projects on GitLab.'}
          </Notice>
        )}
        <TextField
          label="Repository"
          name="repository"
          list={`${formId}-repositories`}
          hint={hintFor(found)}
          placeholder={service === 'gitlab' ? 'group/subgroup/name' : 'owner/name'}
          error={errors.repository}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <datalist id={`${formId}-repositories`}>
          {found.data?.repositories.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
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

interface Found {
  data: { repositories: string[] } | undefined;
  error: Error | null;
}

function hintFor({ data, error }: Found): string {
  if (error) return `Type its name. The list could not be read: ${error.message}`;
  if (!data) return 'Loading your repositories…';
  const count = data.repositories.length;
  if (count === 0) return 'No more repositories to choose from. You can type a name.';
  return `Choose one of ${count}, or type to search.`;
}
