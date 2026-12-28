import {
  type AgentPermissions,
  type AgentProposal,
  type AgentSource,
  agentPermissionsSchema,
  listMachinesRoute,
  listProjectsRoute,
  proposeAgentRoute,
  startAgentRoute,
} from '@eng/contracts';
import { Button, Checkbox, Dialog, ListPlaceholder, Notice, Select, TextArea } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Bot } from 'lucide-react';
import { useState } from 'react';
import { hubQuery, useHubMutation } from '../hub/queries';
import { useDraft } from '../shared/use-draft';
import { useWorkspace } from '../shell/workspace';
import { permissionWords } from './agent-words';
import styles from './agents.module.css';

interface StartAgentDialogProps {
  /** What it is for. Without it, the user picks a project. */
  source?: AgentSource;
  onClose: () => void;
}

const blank: AgentProposal = { prompt: '', projectId: null, needsWorktree: false, note: null };

export function StartAgentDialog({ source, onClose }: StartAgentDialogProps) {
  const { id: workspaceId } = useWorkspace();
  const proposal = useQuery({
    ...hubQuery(proposeAgentRoute, {
      params: { workspaceId },
      body: { source: source ?? { kind: 'project', projectId: '' } },
    }),
    enabled: source !== undefined,
    gcTime: 0,
    // The user may be changing it by now.
    staleTime: 'static',
  });
  const known = source ? proposal.data : blank;
  if (known) return <StartForm source={source} proposal={known} onClose={onClose} />;
  return (
    <Dialog
      title="Start an agent"
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {proposal.error && (
            <Button pending={proposal.isFetching} onClick={() => proposal.refetch()}>
              Try again
            </Button>
          )}
        </>
      }
    >
      {proposal.error ? (
        <Notice kind="error" title={proposal.error.message} />
      ) : (
        <ListPlaceholder label="Writing a prompt to start from" rows={2} />
      )}
    </Dialog>
  );
}

interface StartFormProps {
  source: AgentSource | undefined;
  proposal: AgentProposal;
  onClose: () => void;
}

function StartForm({ source, proposal, onClose }: StartFormProps) {
  const { id: workspaceId } = useWorkspace();
  const params = { workspaceId };
  const navigate = useNavigate();
  const projects = useQuery(hubQuery(listProjectsRoute, { params }));
  const machines = useQuery(hubQuery(listMachinesRoute, { params }));
  const [chosenProject, setProject] = useState(proposal.projectId ?? '');
  const [chosenMachine, setMachine] = useState('');
  const [wantsWorktree, setWorktree] = useState(true);
  const [permissions, setPermissions] = useState<AgentPermissions>('manual');
  const draft = useDraft(
    `new-agent.${workspaceId}.${source ? JSON.stringify(source) : 'any'}`,
    proposal.prompt,
  );
  const start = useHubMutation(startAgentRoute, (agent) => {
    draft.discard();
    onClose();
    void navigate({
      to: '/w/$workspaceId/agents/$agentId',
      params: { workspaceId, agentId: agent.id },
    });
  });

  const allProjects = projects.data?.projects ?? [];
  const project =
    allProjects.find(({ id }) => id === chosenProject) ??
    (allProjects.length === 1 ? allProjects[0] : undefined);
  const allMachines = (machines.data?.machines ?? []).filter(({ id }) => project?.checkouts[id]);
  const usable = allMachines.filter(({ online }) => online !== false);
  const machine = usable.find(({ id }) => id === chosenMachine) ?? usable[0];
  const worktree = proposal.needsWorktree || wantsWorktree;
  const isLoaded = projects.data !== undefined && machines.data !== undefined;
  const problem = start.error ?? projects.error ?? machines.error;

  function submit() {
    if (!project || !machine) return;
    start.mutate({
      params,
      body: {
        source: source ?? { kind: 'project', projectId: project.id },
        projectId: project.id,
        machineId: machine.id,
        worktree,
        permissions,
        prompt: draft.text,
      },
    });
  }

  return (
    <Dialog
      title="Start an agent"
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="main"
            icon={Bot}
            disabled={!project || !machine || draft.text.trim() === ''}
            pending={start.isPending}
            onClick={submit}
          >
            Start agent
          </Button>
        </>
      }
    >
      <div className={styles.start}>
        {proposal.note && <Notice kind="warning" title={proposal.note} />}
        <TextArea
          label="Prompt"
          placeholder="What should it do?"
          value={draft.text}
          onChange={(event) => draft.change(event.target.value)}
          data-focus-first
        />
        {isLoaded && allProjects.length === 0 && (
          <p>
            An agent works in a project.{' '}
            <Link to="/w/$workspaceId/projects" params={params}>
              Add a project first
            </Link>
          </p>
        )}
        {allProjects.length > 0 && source?.kind !== 'project' && (
          <Select
            label="Project"
            options={[
              ...(project ? [] : [{ value: '', label: 'Choose a project', disabled: true }]),
              ...allProjects.map(({ id, repository }) => ({ value: id, label: repository })),
            ]}
            value={project?.id ?? ''}
            onChange={setProject}
          />
        )}
        {isLoaded && project && allMachines.length === 0 && (
          <p>
            The hub does not know where {project.repository} is on any machine.{' '}
            <Link to="/w/$workspaceId/machines" params={params}>
              Set its folder on a machine
            </Link>
          </p>
        )}
        {allMachines.length > 0 && (
          <Select
            label="Machine"
            options={[
              ...(machine ? [] : [{ value: '', label: 'No machine is online', disabled: true }]),
              ...allMachines.map(({ id, device, online }) => ({
                value: id,
                label: online === false ? `${device} (offline)` : device,
                disabled: online === false,
              })),
            ]}
            value={machine?.id ?? ''}
            onChange={setMachine}
          />
        )}
        <Checkbox
          label="Work in a new worktree"
          hint={
            proposal.needsWorktree
              ? "It starts from the change's own branch, so your checkout stays as it is."
              : 'Its own folder and branch, apart from yours. Otherwise it works in your checkout.'
          }
          checked={worktree}
          disabled={proposal.needsWorktree}
          onChange={(event) => setWorktree(event.target.checked)}
        />
        <Select
          label="What it may do"
          hint={permissionWords[permissions].hint}
          options={agentPermissionsSchema.options.map((value) => ({
            value,
            label: permissionWords[value].label,
          }))}
          value={permissions}
          onChange={setPermissions}
        />
        {problem && <Notice kind="error" title={problem.message} />}
      </div>
    </Dialog>
  );
}
