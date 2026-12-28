import {
  addProjectRoute,
  findRepositoriesRoute,
  listProjectsRoute,
  type Machine,
  machineFolderSchema,
  type Project,
  type RepositoryOnMachine,
  removeCheckoutRoute,
  setCheckoutRoute,
} from '@eng/contracts';
import {
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  List,
  ListRow,
  Notice,
  Panel,
  TextField,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { FolderPlus, FolderSearch, FolderX, Plus } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation, useHubRequest } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import { useWorkspace } from '../shell/workspace';
import styles from './machines.module.css';

const folderForm = z.object({ folder: machineFolderSchema });

type Open = { dialog: 'set' | 'forget'; project: Project };

/** Where the workspace's projects are on a machine. */
export function CheckoutsPanel({ machine }: { machine: Machine }) {
  const { id: workspaceId, archived } = useWorkspace();
  const query = useQuery(hubQuery(listProjectsRoute, { params: { workspaceId } }));
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);

  return (
    <Panel title="Projects on this machine" flush>
      <Loaded query={query} label="Loading projects">
        {({ projects }) => (
          <>
            {projects.length === 0 ? (
              <EmptyState title="No projects yet">
                {!archived && 'Look through a folder on this machine to add some.'}
              </EmptyState>
            ) : (
              <List label="Projects on this machine">
                {projects.map((project) => {
                  const path = project.checkouts[machine.id];
                  return (
                    <ListRow
                      key={project.id}
                      title={project.repository}
                      detail={path ?? 'No folder set'}
                      action={
                        !archived && (
                          <div className={layout.actions}>
                            <Button
                              icon={FolderPlus}
                              aria-label={`${path ? 'Change' : 'Set'} folder of ${project.repository}`}
                              onClick={() => setOpen({ dialog: 'set', project })}
                            >
                              {path ? 'Change folder' : 'Set folder'}
                            </Button>
                            {path && (
                              <Button
                                variant="danger"
                                icon={FolderX}
                                aria-label={`Forget folder of ${project.repository}`}
                                onClick={() => setOpen({ dialog: 'forget', project })}
                              >
                                Forget
                              </Button>
                            )}
                          </div>
                        )
                      }
                    />
                  );
                })}
              </List>
            )}
            {!archived && <Finder machine={machine} projects={projects} />}
          </>
        )}
      </Loaded>
      {open?.dialog === 'set' && (
        <SetFolderDialog machine={machine} project={open.project} onClose={close} />
      )}
      {open?.dialog === 'forget' && (
        <ForgetDialog machine={machine} project={open.project} onClose={close} />
      )}
    </Panel>
  );
}

/** Suggests the repositories under a folder. */
function Finder({ machine, projects }: { machine: Machine; projects: Project[] }) {
  const { id: workspaceId } = useWorkspace();
  const find = useHubRequest(findRepositoriesRoute);
  const [folder, setFolder] = useState('');
  const { errors, onSubmit } = useForm(folderForm, (query) => {
    setFolder(query.folder);
    find.mutate({ params: { workspaceId, machineId: machine.id }, query });
  });

  return (
    <div className={styles.found}>
      <div className={styles.search}>
        <form className={layout.form} onSubmit={onSubmit} noValidate>
          <TextField
            label="Find repositories under a folder"
            name="folder"
            placeholder="~/code"
            error={errors.folder}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          <Button type="submit" icon={FolderSearch} pending={find.isPending}>
            Find repositories
          </Button>
        </form>
        {find.error && <Notice kind="error" title={find.error.message} />}
        {find.data?.repositories.length === 0 && (
          <Notice kind="info" title={`No Git repositories under ${folder}`}>
            The hub looks up to five folders deep.
          </Notice>
        )}
      </div>
      {find.data && find.data.repositories.length > 0 && (
        <div className={styles.found}>
          <List label={`Repositories under ${folder}`}>
            {find.data.repositories.map((repository) => (
              <Suggestion
                key={repository.path}
                machine={machine}
                repository={repository}
                projects={projects}
              />
            ))}
          </List>
        </div>
      )}
    </div>
  );
}

interface SuggestionProps {
  machine: Machine;
  repository: RepositoryOnMachine;
  projects: Project[];
}

function Suggestion({ machine, repository, projects }: SuggestionProps) {
  const { id: workspaceId } = useWorkspace();
  const { path, origin } = repository;
  const params = { workspaceId };
  const use = useHubMutation(setCheckoutRoute);
  const add = useHubMutation(addProjectRoute, (project) => setAsCheckout(project.id));
  // It may have been added or removed since the machine was searched.
  const project = projects.find(
    ({ id, connectionId, repository: name, checkouts }) =>
      id === repository.projectId ||
      checkouts[machine.id] === path ||
      (connectionId === repository.connectionId &&
        name.toLowerCase() === origin?.repository.toLowerCase()),
  );
  const problem = add.error ?? use.error;

  function setAsCheckout(projectId: string) {
    use.mutate({ params: { ...params, projectId, machineId: machine.id }, body: { folder: path } });
  }

  function next() {
    if (project?.checkouts[machine.id] === path) return 'In use';
    if (project) {
      return (
        <Button
          icon={FolderPlus}
          aria-label={`Use ${path} for ${project.repository}`}
          pending={use.isPending}
          onClick={() => setAsCheckout(project.id)}
        >
          Use this folder
        </Button>
      );
    }
    if (!origin) return 'Not cloned from a known place';
    const { connectionId } = repository;
    if (!connectionId) return `No connection to ${origin.host}`;
    return (
      <Button
        icon={Plus}
        aria-label={`Add ${origin.repository} as a project`}
        pending={add.isPending || use.isPending}
        onClick={() =>
          add.mutate({ params, body: { connectionId, repository: origin.repository } })
        }
      >
        Add as project
      </Button>
    );
  }

  const step = next();
  return (
    <ListRow
      title={origin?.repository ?? path.split('/').at(-1) ?? path}
      detail={path}
      action={typeof step === 'string' ? <span className={layout.muted}>{step}</span> : step}
    >
      {problem && <Notice kind="error" title={problem.message} />}
    </ListRow>
  );
}

interface DialogProps {
  machine: Machine;
  project: Project;
  onClose: () => void;
}

const formId = 'set-folder';

function SetFolderDialog({ machine, project, onClose }: DialogProps) {
  const { id: workspaceId } = useWorkspace();
  const set = useHubMutation(setCheckoutRoute, onClose);
  const { errors, onSubmit } = useForm(folderForm, (body) =>
    set.mutate({ params: { workspaceId, projectId: project.id, machineId: machine.id }, body }),
  );
  return (
    <Dialog
      title={`${project.repository} on ${machine.device}`}
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="main" type="submit" form={formId} pending={set.isPending}>
            Save folder
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
        <TextField
          label="Folder"
          name="folder"
          defaultValue={project.checkouts[machine.id]}
          placeholder="~/code/web"
          hint="Where the repository is on that machine. The hub looks whether it is there."
          error={errors.folder}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        {set.error && <Notice kind="error" title={set.error.message} />}
      </form>
    </Dialog>
  );
}

function ForgetDialog({ machine, project, onClose }: DialogProps) {
  const { id: workspaceId } = useWorkspace();
  const forget = useHubMutation(removeCheckoutRoute, onClose);
  return (
    <ConfirmDialog
      title={`Forget where ${project.repository} is on ${machine.device}?`}
      open
      onOpenChange={onClose}
      confirm={{ label: 'Forget folder', icon: FolderX, danger: true }}
      pending={forget.isPending}
      problem={forget.error?.message}
      onConfirm={() =>
        forget.mutate({ params: { workspaceId, projectId: project.id, machineId: machine.id } })
      }
    >
      <p>
        Agents can't work on it there until you set the folder again. The folder itself and all that
        is in it stay.
      </p>
    </ConfirmDialog>
  );
}
