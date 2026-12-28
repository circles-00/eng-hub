import {
  addProjectRoute,
  type Connection,
  listProjectsRoute,
  listRepositoriesRoute,
} from '@eng/contracts';
import { Button, ButtonLink, Dialog, Notice, Select, TextField } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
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
  const [typedOwner, setTypedOwner] = useState('');
  const owner = useSettled(service === 'github' ? ownerIn(typedOwner) : '');
  const params = { workspaceId, connectionId };
  const found = useQuery({
    ...hubQuery(listRepositoriesRoute, { params, query: owner ? { owner } : {} }, slowMs),
    // Typing the name works without it.
    retry: false,
    meta: { isBackground: true },
  });
  const projects = useQuery(hubQuery(listProjectsRoute, { params: { workspaceId } }));
  const seesNothing =
    found.data?.repositories.length === 0 &&
    (service === 'gitlab' || owner !== '') &&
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
        {service === 'github' && (
          <TextField
            label="Organization"
            hint="GitHub may not list an organization's repositories until you name it here. Leave it empty for your own."
            placeholder="The name in github.com/name"
            value={typedOwner}
            onChange={(event) => setTypedOwner(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        )}
        {seesNothing && (
          <Notice
            kind="warning"
            title={`This token can't see any repositories here`}
            action={
              <ButtonLink link={<Link to="/w/$workspaceId/connections" params={{ workspaceId }} />}>
                Go to Connections
              </ButtonLink>
            }
          >
            {service === 'github'
              ? 'On GitHub, check that you chose the repositories under Repository access and that the organization has approved the token.'
              : 'Check that you are a member of the projects on GitLab.'}
          </Notice>
        )}
        <TextField
          label="Repository"
          name="repository"
          list={`${formId}-repositories`}
          hint={hintFor(found, service === 'github' && !owner)}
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

/** The name alone, also when the page's address was pasted. */
function ownerIn(typed: string): string {
  return typed
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '')
    .replace(/^@|\/.*$/g, '');
}

/** The text once typing has stopped, so that GitHub isn't asked about every letter. */
function useSettled(text: string): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), 500);
    return () => clearTimeout(timer);
  }, [text]);
  return settled;
}

function hintFor({ data, error }: Found, mayNeedOwner: boolean): string {
  if (error) return `Type its name. The list could not be read: ${error.message}`;
  if (!data) return 'Loading your repositories…';
  const count = data.repositories.length;
  if (count === 0 && mayNeedOwner) return 'Nothing listed. Enter your organization above.';
  if (count === 0) return 'No more repositories to choose from. You can type a name.';
  return `Choose one of ${count}, or type to search.`;
}
