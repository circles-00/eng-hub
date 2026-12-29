import {
  type AgentPermissions,
  type AgentProposal,
  type AgentSource,
  agentToolSchema,
  agentTools,
  listMachinesRoute,
  listProjectsRoute,
  proposeAgentRoute,
  startAgentRoute,
} from '@eng/contracts';
import {
  Button,
  Checkbox,
  Dialog,
  ListPlaceholder,
  Notice,
  Select,
  TextArea,
  Link as TextLink,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from '@tanstack/react-router';
import { Bot } from 'lucide-react';
import { useState } from 'react';
import { HubError } from '../hub/call-hub';
import { hubQuery, useHubMutation } from '../hub/queries';
import { ModelFields } from '../review/model-fields';
import { findToolOnMachine } from '../review/review-tools';
import { setting } from '../shared/browser-memory';
import { useDraft } from '../shared/use-draft';
import { useSetting } from '../shared/use-setting';
import { useWorkspace } from '../shell/workspace';
import { modelChoice, PermissionsField, permissionsFor } from './agent-settings-dialog';
import styles from './agents.module.css';
import { ConflictPlace, ConflictRules, useConflictPlace } from './conflict-place';

const lastTool = setting('agent.tool', agentToolSchema.options, 'claude');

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
      title={titleFor(source)}
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {proposal.error && !isFinal(proposal.error) && (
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

/** The hub looked and said no, as for a fork. Asking again changes nothing. */
const isFinal = (error: Error) => error instanceof HubError && error.code === 'conflict';

const titleFor = (source: AgentSource | undefined) =>
  source?.kind === 'conflicts' ? 'Fix conflicts with an agent' : 'Start an agent';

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
  const [tool, setTool] = useSetting(lastTool);
  const [model, setModel] = useState(() => modelChoice(null));
  const [wanted, setPermissions] = useState<AgentPermissions>('manual');
  const isForConflicts = source?.kind === 'conflicts';
  const permissions = permissionsFor(tool, isForConflicts).includes(wanted) ? wanted : 'manual';
  const draft = useDraft(
    `new-agent.${workspaceId}.${source ? JSON.stringify(source) : 'any'}`,
    proposal.prompt,
  );
  const returnTo = useLocation({ select: ({ href }) => href });
  const start = useHubMutation(startAgentRoute, (agent) => {
    draft.discard();
    onClose();
    void navigate({
      to: '/w/$workspaceId/agents/$agentId',
      params: { workspaceId, agentId: agent.id },
      search: { from: returnTo },
    });
  });

  const allProjects = projects.data?.projects ?? [];
  const project =
    allProjects.find(({ id }) => id === chosenProject) ??
    (allProjects.length === 1 && !isForConflicts ? allProjects[0] : undefined);
  const allMachines = (machines.data?.machines ?? []).filter(({ id }) => project?.checkouts[id]);
  const usable = allMachines.filter(({ online }) => online !== false);
  const machine = usable.find(({ id }) => id === chosenMachine) ?? usable[0];
  const conflicts = source?.kind === 'conflicts' ? source : undefined;
  const place = useConflictPlace(conflicts?.changeId, machine?.id);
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
        tool,
        model: model.model,
        permissions,
        prompt: draft.text,
      },
    });
  }

  const prompt = (
    <TextArea
      label="Prompt"
      placeholder="What should it do?"
      value={draft.text}
      onChange={(event) => draft.change(event.target.value)}
      // Where it works comes first for conflicts.
      {...(!conflicts && { 'data-focus-first': true })}
    />
  );

  return (
    <Dialog
      title={titleFor(source)}
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="main"
            icon={Bot}
            disabled={
              !project ||
              !machine ||
              draft.text.trim() === '' ||
              model.modelError !== undefined ||
              (conflicts && !place.data)
            }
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
        {!conflicts && prompt}
        {isLoaded && allProjects.length === 0 && (
          <p>
            An agent works in a project.{' '}
            <TextLink>
              <Link to="/w/$workspaceId/projects" params={params}>
                Add a project first
              </Link>
            </TextLink>
          </p>
        )}
        {conflicts && allProjects.length > 0 && !project && (
          <p>
            Its repository is not one of your projects yet.{' '}
            <TextLink>
              <Link to="/w/$workspaceId/projects" params={params}>
                Add it as a project first
              </Link>
            </TextLink>
          </p>
        )}
        {allProjects.length > 0 && !conflicts && source?.kind !== 'project' && (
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
            <TextLink>
              <Link to="/w/$workspaceId/machines" params={params}>
                Set its folder on a machine
              </Link>
            </TextLink>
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
        {conflicts ? (
          <>
            {machine && <ConflictPlace place={place} device={machine.device} />}
            {problem && <Notice kind="error" title={problem.message} />}
            {project && <ConflictRules projectId={project.id} />}
            {prompt}
          </>
        ) : (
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
        )}
        <Select
          label="Tool"
          options={agentToolSchema.options.map((value) => {
            const { name } = agentTools[value];
            const isMissing = machine && findToolOnMachine(machine, value)?.path === null;
            return { value, label: isMissing ? `${name} (not on ${machine.device})` : name };
          })}
          value={tool}
          onChange={(next) => {
            setTool(next);
            setModel(modelChoice(null));
          }}
        />
        <ModelFields
          workspaceId={workspaceId}
          machine={machine}
          tool={tool}
          value={model}
          onChange={setModel}
          hasEffort={false}
          showMachineHints={false}
        />
        <PermissionsField
          tool={tool}
          mustCommit={isForConflicts}
          value={permissions}
          onChange={setPermissions}
        />
        {!conflicts && problem && <Notice kind="error" title={problem.message} />}
      </div>
    </Dialog>
  );
}
