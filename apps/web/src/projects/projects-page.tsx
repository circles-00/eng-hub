import {
  changeProjectRoute,
  listConnectionsRoute,
  listProjectsRoute,
  type Project,
  removeProjectRoute,
} from '@eng/contracts';
import {
  Button,
  ButtonLink,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ExternalLink,
  List,
  ListRow,
  Notice,
  PageHeader,
  Panel,
  TextField,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { serviceNames } from '../connections/services';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { useWorkspacePage } from '../shell/workspace';
import { AddProjectDialog, isForge } from './add-project-dialog';
import styles from './projects-page.module.css';

type Open = { dialog: 'add' } | { dialog: 'change' | 'remove'; project: Project };

export function ProjectsPage() {
  const workspace = useWorkspacePage('Projects');
  const params = { workspaceId: workspace.id };
  const query = useQuery(hubQuery(listProjectsRoute, { params }));
  const connections = useQuery(hubQuery(listConnectionsRoute, { params }));
  const forges = connections.data?.connections.filter(isForge);
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);

  const addButton = !workspace.archived && (
    <Button variant="main" icon={Plus} onClick={() => setOpen({ dialog: 'add' })}>
      Add project
    </Button>
  );
  const firstStep =
    forges?.length === 0 ? (
      <ButtonLink variant="main" link={<Link to="/w/$workspaceId/connections" params={params} />}>
        Connect GitHub or GitLab
      </ButtonLink>
    ) : (
      addButton
    );

  return (
    <>
      <PageHeader title="Projects">
        {query.data && query.data.projects.length > 0 && addButton}
      </PageHeader>
      <Panel flush>
        <Loaded query={query} label="Loading projects">
          {({ projects }) =>
            projects.length === 0 ? (
              <EmptyState title="No projects yet" action={firstStep}>
                A project is a repository. Its open changes are listed under Reviews.
              </EmptyState>
            ) : (
              <List label="Projects">
                {projects.map((project) => (
                  <ListRow
                    key={project.id}
                    title={project.repository}
                    detail={
                      <span className={styles.detail}>
                        <span>
                          Changes go into <code>{project.baseBranch}</code>
                        </span>
                        <ExternalLink href={project.url}>
                          {serviceNames[project.service]}
                        </ExternalLink>
                      </span>
                    }
                    action={
                      !workspace.archived && (
                        <div className={layout.actions}>
                          <Button
                            icon={Pencil}
                            aria-label={`Edit ${project.repository}`}
                            onClick={() => setOpen({ dialog: 'change', project })}
                          >
                            Edit
                          </Button>
                          <Button
                            variant="danger"
                            icon={Trash2}
                            aria-label={`Remove ${project.repository}`}
                            onClick={() => setOpen({ dialog: 'remove', project })}
                          >
                            Remove
                          </Button>
                        </div>
                      )
                    }
                  />
                ))}
              </List>
            )
          }
        </Loaded>
      </Panel>
      {open?.dialog === 'add' && forges && forges.length > 0 && (
        <AddProjectDialog workspaceId={workspace.id} connections={forges} onClose={close} />
      )}
      {open?.dialog === 'change' && (
        <ChangeProjectDialog workspaceId={workspace.id} project={open.project} onClose={close} />
      )}
      {open?.dialog === 'remove' && (
        <RemoveProjectDialog workspaceId={workspace.id} project={open.project} onClose={close} />
      )}
    </>
  );
}

const formId = 'change-project';

interface DialogProps {
  workspaceId: string;
  project: Project;
  onClose: () => void;
}

function ChangeProjectDialog({ workspaceId, project, onClose }: DialogProps) {
  const change = useHubMutation(changeProjectRoute, onClose);
  const { errors, onSubmit } = useForm(changeProjectRoute.body, (body) =>
    change.mutate({ params: { workspaceId, projectId: project.id }, body }),
  );
  return (
    <Dialog
      title={`Edit ${project.repository}`}
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="main" type="submit" form={formId} pending={change.isPending}>
            Save project
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
        <TextField
          label="Base branch"
          name="baseBranch"
          defaultValue={project.baseBranch}
          hint="The branch that changes are merged into."
          error={errors.baseBranch}
          autoComplete="off"
          spellCheck={false}
        />
        {change.error && <Notice kind="error" title={change.error.message} />}
      </form>
    </Dialog>
  );
}

function RemoveProjectDialog({ workspaceId, project, onClose }: DialogProps) {
  const remove = useHubMutation(removeProjectRoute, onClose);
  return (
    <ConfirmDialog
      title={`Remove ${project.repository}?`}
      open
      onOpenChange={onClose}
      confirm={{ label: 'Remove project', icon: Trash2, danger: true }}
      pending={remove.isPending}
      problem={remove.error?.message}
      onConfirm={() => remove.mutate({ params: { workspaceId, projectId: project.id } })}
    >
      <p>
        Its open changes leave the lists, except those that ask for your review. Nothing changes on{' '}
        {serviceNames[project.service]}, and you can add it again.
      </p>
    </ConfirmDialog>
  );
}
