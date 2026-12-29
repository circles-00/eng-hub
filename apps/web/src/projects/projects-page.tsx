import {
  branchSchema,
  changeProjectRoute,
  jiraKeysSchema,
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
import { Bot, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { StartAgentDialog } from '../agents/start-agent-dialog';
import { serviceNames } from '../connections/services';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { useWorkspacePage } from '../shell/workspace';
import { AddProjectDialog, isForge } from './add-project-dialog';
import styles from './projects-page.module.css';

type Open = { dialog: 'add' } | { dialog: 'start' | 'change' | 'remove'; project: Project };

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
                    opener={
                      <Link
                        to="/w/$workspaceId/projects/$projectId"
                        params={{ ...params, projectId: project.id }}
                      />
                    }
                    detail={
                      <span className={styles.detail}>
                        <span>
                          Changes go into <code>{project.baseBranch}</code>
                        </span>
                        {project.jiraKeys.length > 0 && (
                          <span>
                            Jira:{' '}
                            {project.jiraKeys.map((key, index) => (
                              <span key={key}>
                                {index > 0 ? ', ' : ''}
                                <code>{key}</code>
                              </span>
                            ))}
                          </span>
                        )}
                        <ExternalLink href={project.url}>
                          {serviceNames[project.service]}
                        </ExternalLink>
                      </span>
                    }
                    action={
                      !workspace.archived && (
                        <div className={layout.actions}>
                          <Button
                            icon={Bot}
                            aria-label={`Start agent in ${project.repository}`}
                            onClick={() => setOpen({ dialog: 'start', project })}
                          >
                            Start agent
                          </Button>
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
      {open?.dialog === 'start' && (
        <StartAgentDialog
          source={{ kind: 'project', projectId: open.project.id }}
          onClose={close}
        />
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

const editProjectFormSchema = z.object({
  baseBranch: branchSchema,
  jiraKeys: z
    .string()
    .transform((raw) => raw.split(/[\s,]+/).filter(Boolean))
    .pipe(jiraKeysSchema),
});

interface DialogProps {
  workspaceId: string;
  project: Project;
  onClose: () => void;
}

function ChangeProjectDialog({ workspaceId, project, onClose }: DialogProps) {
  const change = useHubMutation(changeProjectRoute, onClose);
  const { errors, onSubmit } = useForm(editProjectFormSchema, (body) =>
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
        <TextField
          label="Jira project keys"
          name="jiraKeys"
          defaultValue={project.jiraKeys.join(', ')}
          placeholder="WEB, API"
          hint="Comma- or space-separated keys used to match linked tickets."
          error={errors.jiraKeys}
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
      <p>Rules, skills and agent profiles that only this project has are deleted for good.</p>
      <p>
        Its files stay on your machines: the checkouts, the worktrees of its agents, and the copies
        of its rules and skills. Agents that run go on.
      </p>
    </ConfirmDialog>
  );
}
