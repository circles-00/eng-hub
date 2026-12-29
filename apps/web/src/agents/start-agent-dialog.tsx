import {
  type AgentDefaults,
  type AgentLocationMode,
  type AgentPermissions,
  type AgentProposal,
  type AgentPrPolicy,
  type AgentSource,
  type AgentTool,
  type AgentWorkMode,
  agentToolSchema,
  agentTools,
  defaultAgentDefaults,
  listMachinesRoute,
  listProjectsRoute,
  proposeAgentRoute,
  readAgentDefaultsRoute,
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
  TextField,
  Link as TextLink,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from '@tanstack/react-router';
import { Bot } from 'lucide-react';
import { useEffect, useState } from 'react';
import { callHub, HubError } from '../hub/call-hub';
import { hubQuery, useHubMutation } from '../hub/queries';
import { ModelFields } from '../review/model-fields';
import { findToolOnMachine, validateModelInput } from '../review/review-tools';
import { useDraft } from '../shared/use-draft';
import { useWorkspace } from '../shell/workspace';
import { modelChoice, PermissionsField, permissionsFor } from './agent-settings-dialog';
import styles from './agents.module.css';
import { ConflictPlace, ConflictRules, useConflictPlace } from './conflict-place';

interface StartAgentDialogProps {
  /** What it is for. Without it, the user starts in a directory (by default) or project. */
  source?: AgentSource;
  initialMachineId?: string | undefined;
  initialDirectory?: string | undefined;
  initialPrompt?: string | undefined;
  initialWorkMode?: AgentWorkMode | undefined;
  onClose: () => void;
}

const blank: AgentProposal = { prompt: '', projectId: null, needsWorktree: false, note: null };

export function StartAgentDialog({
  source,
  initialMachineId,
  initialDirectory,
  initialPrompt,
  initialWorkMode,
  onClose,
}: StartAgentDialogProps) {
  const { id: workspaceId } = useWorkspace();
  const params = { workspaceId };
  const defaultsQuery = useQuery(hubQuery(readAgentDefaultsRoute, { params }));
  const defaults = defaultsQuery.data;

  const needsServerProposal =
    source !== undefined &&
    source.kind !== 'directory' &&
    source.kind !== 'fix' &&
    initialPrompt === undefined;

  const effectiveInitialMode = initialWorkMode ?? defaults?.workMode ?? 'work';
  const effectiveInitialPr = defaults?.prPolicy ?? 'commit_only';

  const proposal = useQuery({
    ...hubQuery(proposeAgentRoute, {
      params,
      body: {
        source: source ?? { kind: 'directory', directory: '~' },
        workMode: effectiveInitialMode,
        prPolicy: effectiveInitialPr,
      },
    }),
    enabled: needsServerProposal && defaultsQuery.isFetched,
    gcTime: 0,
    staleTime: 'static',
  });

  const readyDefaults = defaults ?? (defaultsQuery.isError ? defaultAgentDefaults : undefined);
  const knownProposal: AgentProposal | undefined =
    initialPrompt !== undefined
      ? { prompt: initialPrompt, projectId: null, needsWorktree: false, note: null }
      : needsServerProposal
        ? proposal.data
        : blank;

  if (readyDefaults && knownProposal) {
    return (
      <StartForm
        source={source}
        proposal={knownProposal}
        defaults={readyDefaults}
        initialMachineId={initialMachineId}
        initialDirectory={initialDirectory}
        initialWorkMode={initialWorkMode}
        hasCustomInitialPrompt={initialPrompt !== undefined}
        onClose={onClose}
      />
    );
  }

  const loadError = proposal.error ?? defaultsQuery.error;

  return (
    <Dialog
      title={titleFor(source)}
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {loadError && !isFinal(loadError) && (
            <Button
              pending={proposal.isFetching || defaultsQuery.isFetching}
              onClick={() => {
                void defaultsQuery.refetch();
                if (needsServerProposal) void proposal.refetch();
              }}
            >
              Try again
            </Button>
          )}
        </>
      }
    >
      {loadError ? (
        <Notice kind="error" title={loadError.message} />
      ) : (
        <ListPlaceholder label="Writing a prompt to start from" rows={2} />
      )}
    </Dialog>
  );
}

/** The hub looked and said no, as for a fork. Asking again changes nothing. */
const isFinal = (error: Error) => error instanceof HubError && error.code === 'conflict';

const titleFor = (source: AgentSource | undefined) =>
  source?.kind === 'conflicts'
    ? 'Fix conflicts with an agent'
    : source?.kind === 'fix'
      ? `Fix ${source.target}`
      : 'Start an agent';

interface StartFormProps {
  source: AgentSource | undefined;
  proposal: AgentProposal;
  defaults: AgentDefaults;
  initialMachineId?: string | undefined;
  initialDirectory?: string | undefined;
  initialWorkMode?: AgentWorkMode | undefined;
  hasCustomInitialPrompt: boolean;
  onClose: () => void;
}

function StartForm({
  source,
  proposal,
  defaults,
  initialMachineId,
  initialDirectory,
  initialWorkMode,
  hasCustomInitialPrompt,
  onClose,
}: StartFormProps) {
  const { id: workspaceId } = useWorkspace();
  const params = { workspaceId };
  const navigate = useNavigate();
  const projects = useQuery(hubQuery(listProjectsRoute, { params }));
  const machines = useQuery(hubQuery(listMachinesRoute, { params }));

  const isForConflicts = source?.kind === 'conflicts';
  const isLockedToProject =
    isForConflicts || source?.kind === 'project' || source?.kind === 'findings';
  const isForFix = source?.kind === 'fix';
  const isForTicket = source?.kind === 'ticket';

  const [locationMode, setLocationMode] = useState<AgentLocationMode>(() =>
    isLockedToProject ? 'project' : isForFix ? 'directory' : defaults.locationMode,
  );
  const [workMode, setWorkMode] = useState<AgentWorkMode>(
    () => initialWorkMode ?? defaults.workMode,
  );
  const [prPolicy, setPrPolicy] = useState<AgentPrPolicy>(defaults.prPolicy);
  const [chosenProject, setProject] = useState(
    source?.kind === 'project' ? source.projectId : (proposal.projectId ?? ''),
  );
  const [chosenMachine, setMachine] = useState(initialMachineId ?? '');
  const [directoryInput, setDirectoryInput] = useState<string>(() => {
    if (initialDirectory) return initialDirectory;
    if (source?.kind === 'directory') return source.directory;
    return defaults.defaultDirectory || '~';
  });
  const [directoryTouched, setDirectoryTouched] = useState(
    Boolean(initialDirectory || source?.kind === 'directory' || defaults.defaultDirectory !== '~'),
  );
  const [wantsWorktree, setWorktree] = useState(() =>
    isForFix || initialDirectory === '~' ? false : defaults.defaultWorktree,
  );

  const [tool, setTool] = useState<AgentTool>(defaults.tool);
  const [model, setModel] = useState(() =>
    modelChoice(defaults.choices[defaults.tool]?.model ?? null),
  );
  const [wanted, setPermissions] = useState<AgentPermissions>(() => {
    const mode = initialWorkMode ?? defaults.workMode;
    if (mode === 'plan' && agentTools[defaults.tool].permissions.includes('plan')) {
      return 'plan';
    }
    return defaults.choices[defaults.tool]?.permissions ?? 'manual';
  });
  const [updatingPrompt, setUpdatingPrompt] = useState(false);

  const allowedPermissions = permissionsFor(tool, isForConflicts);
  const permissions = allowedPermissions.includes(wanted) ? wanted : 'manual';

  const draftKey = `new-agent.${workspaceId}.${source ? JSON.stringify(source) : 'any'}${hasCustomInitialPrompt ? `.fix` : ''}`;
  const draft = useDraft(draftKey, proposal.prompt);
  const [lastAutoPrompt, setLastAutoPrompt] = useState(proposal.prompt);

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
  const allKnownMachines = machines.data?.machines ?? [];
  const matchedProject =
    allProjects.find(({ id }) => id === chosenProject) ??
    (allProjects.length === 1 && !isForConflicts ? allProjects[0] : undefined);

  const eligibleMachines =
    locationMode === 'project'
      ? allKnownMachines.filter(({ id }) => matchedProject?.checkouts[id])
      : allKnownMachines;
  const usableMachines = eligibleMachines.filter(({ online }) => online !== false);
  const machine = usableMachines.find(({ id }) => id === chosenMachine) ?? usableMachines[0];

  // If the user has not typed or saved a custom default directory yet, pre-fill a matched project checkout when available on this machine.
  useEffect(() => {
    if (directoryTouched || locationMode !== 'directory' || !machine) return;
    const suggested =
      matchedProject?.checkouts[machine.id] ||
      allProjects.map((p) => p.checkouts[machine.id]).find(Boolean);
    if (suggested) {
      setDirectoryInput(suggested);
    }
  }, [directoryTouched, locationMode, machine, matchedProject, allProjects]);

  const knownFoldersOnMachine = machine
    ? [
        ...new Set(
          [
            defaults.defaultDirectory,
            ...allProjects
              .map((p) => p.checkouts[machine.id])
              .filter((v): v is string => Boolean(v)),
            '~',
          ].filter(Boolean),
        ),
      ]
    : [];

  const conflicts = source?.kind === 'conflicts' ? source : undefined;
  const place = useConflictPlace(conflicts?.changeId, machine?.id);
  const effectiveDirectory = directoryInput.trim();
  const isBareHome = effectiveDirectory === '~';
  const worktree =
    proposal.needsWorktree || (wantsWorktree && !(locationMode === 'directory' && isBareHome));
  const isLoaded = projects.data !== undefined && machines.data !== undefined;
  const problem = start.error ?? projects.error ?? machines.error;

  async function refreshTicketPrompt(nextMode: AgentWorkMode, nextPrPolicy: AgentPrPolicy) {
    if (source?.kind !== 'ticket') return;
    const canReplaceAutomatically =
      draft.text.trim() === '' || draft.text.trim() === lastAutoPrompt.trim();
    if (!canReplaceAutomatically) return;
    setUpdatingPrompt(true);
    try {
      const updated = await callHub(proposeAgentRoute, {
        params,
        body: { source, workMode: nextMode, prPolicy: nextPrPolicy },
      });
      setLastAutoPrompt(updated.prompt);
      draft.change(updated.prompt);
    } catch {
      // Keep the current draft text if Jira is temporarily unreachable.
    } finally {
      setUpdatingPrompt(false);
    }
  }

  function handleWorkModeChange(nextMode: AgentWorkMode) {
    setWorkMode(nextMode);
    if (nextMode === 'plan' && agentTools[tool].permissions.includes('plan')) {
      setPermissions('plan');
    } else if (nextMode === 'work' && wanted === 'plan') {
      setPermissions(defaults.choices[tool]?.permissions ?? 'manual');
    }
    void refreshTicketPrompt(nextMode, prPolicy);
  }

  function handlePrPolicyChange(nextPr: AgentPrPolicy) {
    setPrPolicy(nextPr);
    void refreshTicketPrompt(workMode, nextPr);
  }

  function handleToolChange(nextTool: AgentTool) {
    setTool(nextTool);
    const saved = defaults.choices[nextTool];
    setModel(modelChoice(saved?.model ?? null));
    if (workMode === 'plan' && agentTools[nextTool].permissions.includes('plan')) {
      setPermissions('plan');
    } else if (saved && agentTools[nextTool].permissions.includes(saved.permissions)) {
      setPermissions(saved.permissions);
    }
  }

  function submit() {
    if (!machine) return;
    const resolvedModel = model.customMode
      ? validateModelInput(model.customText).value
      : model.model;

    if (locationMode === 'project') {
      if (!matchedProject) return;
      start.mutate({
        params,
        body: {
          source: source ?? { kind: 'project', projectId: matchedProject.id },
          projectId: matchedProject.id,
          machineId: machine.id,
          worktree,
          tool,
          model: resolvedModel,
          permissions,
          prompt: draft.text,
        },
      });
      return;
    }

    if (!effectiveDirectory) return;
    start.mutate({
      params,
      body: {
        source:
          source && source.kind !== 'project'
            ? source
            : { kind: 'directory', directory: effectiveDirectory },
        projectId: null,
        directory: effectiveDirectory,
        machineId: machine.id,
        worktree,
        tool,
        model: resolvedModel,
        permissions,
        prompt: draft.text,
      },
    });
  }

  const canSubmit =
    machine !== undefined &&
    (locationMode === 'project' ? matchedProject !== undefined : effectiveDirectory !== '') &&
    draft.text.trim() !== '' &&
    model.modelError === undefined &&
    (!conflicts || Boolean(place.data));

  const prompt = (
    <TextArea
      label="Prompt"
      placeholder={
        workMode === 'plan' ? 'What should it analyse and explain concisely?' : 'What should it do?'
      }
      value={draft.text}
      onChange={(event) => draft.change(event.target.value)}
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
            disabled={!canSubmit || updatingPrompt}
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

        {!conflicts && source?.kind !== 'findings' && !isForFix && (
          <div className={styles.row}>
            <Select
              label="Working mode"
              value={workMode}
              onChange={handleWorkModeChange}
              options={[
                { value: 'work', label: 'Work — implement directly' },
                { value: 'plan', label: 'Analyse & plan — concise overview' },
              ]}
            />
            {workMode === 'work' && isForTicket && (
              <Select
                label="Commit & PR"
                value={prPolicy}
                onChange={handlePrPolicyChange}
                options={[
                  { value: 'commit_only', label: 'Commit locally (no PR)' },
                  { value: 'pr_on_approve', label: 'Ask before opening PR' },
                  { value: 'auto_pr', label: 'Auto-open PR when done' },
                ]}
              />
            )}
          </div>
        )}

        {!conflicts && prompt}

        {!isLockedToProject && !isForFix && (
          <Select
            label="Start under"
            value={locationMode}
            onChange={(next) => setLocationMode(next)}
            options={[
              { value: 'directory', label: 'Directory' },
              { value: 'project', label: 'Project' },
            ]}
          />
        )}

        {locationMode === 'directory' ? (
          <>
            {isLoaded && allKnownMachines.length === 0 && (
              <p>
                Connect a machine to run agents on it.{' '}
                <TextLink>
                  <Link to="/w/$workspaceId/machines/add" params={params}>
                    Add a machine first
                  </Link>
                </TextLink>
              </p>
            )}
            {allKnownMachines.length > 0 && (
              <Select
                label="Machine"
                options={[
                  ...(machine
                    ? []
                    : [{ value: '', label: 'No machine is online', disabled: true }]),
                  ...allKnownMachines.map(({ id, device, online }) => ({
                    value: id,
                    label: online === false ? `${device} (offline)` : device,
                    disabled: online === false,
                  })),
                ]}
                value={machine?.id ?? ''}
                onChange={setMachine}
              />
            )}
            <TextField
              label="Directory"
              hint="Folder on the machine where the agent starts. Supports ~ for your home folder."
              placeholder="~/CodingProjects"
              value={directoryInput}
              onChange={(event) => {
                setDirectoryTouched(true);
                setDirectoryInput(event.target.value);
              }}
            />
            {knownFoldersOnMachine.length > 1 && (
              <div className={styles.quickDirs}>
                <span>Quick pick:</span>
                {knownFoldersOnMachine.slice(0, 4).map((folder) => (
                  <Button
                    key={folder}
                    variant="quiet"
                    onClick={() => {
                      setDirectoryTouched(true);
                      setDirectoryInput(folder);
                    }}
                  >
                    {folder}
                  </Button>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            {isLoaded && allProjects.length === 0 && (
              <p>
                An agent in Project mode works in a project.{' '}
                <TextLink>
                  <Link to="/w/$workspaceId/projects" params={params}>
                    Add a project first
                  </Link>
                </TextLink>
              </p>
            )}
            {conflicts && allProjects.length > 0 && !matchedProject && (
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
                  ...(matchedProject
                    ? []
                    : [{ value: '', label: 'Choose a project', disabled: true }]),
                  ...allProjects.map(({ id, repository }) => ({ value: id, label: repository })),
                ]}
                value={matchedProject?.id ?? ''}
                onChange={setProject}
              />
            )}
            {isLoaded && matchedProject && eligibleMachines.length === 0 && (
              <p>
                The hub does not know where {matchedProject.repository} is on any machine.{' '}
                <TextLink>
                  <Link to="/w/$workspaceId/machines" params={params}>
                    Set its folder on a machine
                  </Link>
                </TextLink>
              </p>
            )}
            {eligibleMachines.length > 0 && (
              <Select
                label="Machine"
                options={[
                  ...(machine
                    ? []
                    : [{ value: '', label: 'No machine is online', disabled: true }]),
                  ...eligibleMachines.map(({ id, device, online }) => ({
                    value: id,
                    label: online === false ? `${device} (offline)` : device,
                    disabled: online === false,
                  })),
                ]}
                value={machine?.id ?? ''}
                onChange={setMachine}
              />
            )}
          </>
        )}

        {conflicts ? (
          <>
            {machine && <ConflictPlace place={place} device={machine.device} />}
            {problem && <Notice kind="error" title={problem.message} />}
            {matchedProject && <ConflictRules projectId={matchedProject.id} />}
            {prompt}
          </>
        ) : (
          !isBareHome && (
            <Checkbox
              label="Work in a new worktree"
              hint={
                proposal.needsWorktree
                  ? "It starts from the change's own branch, so your checkout stays as it is."
                  : 'Its own folder and branch inside Git, apart from yours. Uncheck for non-Git folders or to work directly in your checkout.'
              }
              checked={worktree}
              disabled={proposal.needsWorktree}
              onChange={(event) => setWorktree(event.target.checked)}
            />
          )
        )}

        <Select
          label="Tool"
          options={agentToolSchema.options.map((value) => {
            const { name } = agentTools[value];
            const isMissing = machine && findToolOnMachine(machine, value)?.path === null;
            return { value, label: isMissing ? `${name} (not on ${machine.device})` : name };
          })}
          value={tool}
          onChange={handleToolChange}
        />
        <ModelFields
          key={`${tool}:${machine?.id ?? 'none'}`}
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
