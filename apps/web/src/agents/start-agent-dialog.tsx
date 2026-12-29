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
  sendCommentsRoute,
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
import { HubError } from '../hub/call-hub';
import { hubQuery, useHubMutation } from '../hub/queries';
import { ModelFields } from '../review/model-fields';
import { findToolOnMachine, validateModelInput } from '../review/review-tools';
import { randomId } from '../shared/random-id';
import { useDraft } from '../shared/use-draft';
import { useWorkspace } from '../shell/workspace';
import { modelChoice, PermissionsField, permissionsFor } from './agent-settings-dialog';
import styles from './agents.module.css';
import { BranchPlace, ConflictRules, useBranchPlace } from './branch-place';

interface StartAgentDialogProps {
  /** What it is for. Without it, the user starts in a directory (by default) or project. */
  source?: AgentSource;
  initialMachineId?: string | undefined;
  initialDirectory?: string | undefined;
  initialPrompt?: string | undefined;
  initialWorkMode?: AgentWorkMode | undefined;
  onClose: () => void;
}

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

  const proposal = useQuery({
    ...hubQuery(proposeAgentRoute, {
      params,
      body: { source: source ?? { kind: 'directory', directory: '~' } },
    }),
    enabled: initialPrompt === undefined,
    gcTime: 0,
    staleTime: 'static',
  });

  const readyDefaults = defaults ?? (defaultsQuery.isError ? defaultAgentDefaults : undefined);
  const knownProposal: AgentProposal | undefined =
    initialPrompt === undefined
      ? proposal.data
      : {
          prompt: initialPrompt,
          guidelines: null,
          projectId: null,
          needsWorktree: false,
          note: null,
        };

  if (readyDefaults && knownProposal) {
    return (
      <StartForm
        source={source}
        proposal={knownProposal}
        defaults={readyDefaults}
        initialMachineId={initialMachineId}
        initialDirectory={initialDirectory}
        initialWorkMode={initialWorkMode}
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
                if (initialPrompt === undefined) void proposal.refetch();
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
    : source?.kind === 'comments'
      ? 'Fix comments with an agent'
      : source?.kind === 'fix'
        ? `Fix ${source.target}`
        : 'Start an agent';

const prChoices = [
  { value: 'commit_only', label: 'Commit locally (no PR)' },
  { value: 'pr_on_approve', label: 'Ask before opening PR' },
  { value: 'auto_pr', label: 'Auto-open PR when done' },
] as const;

const pushChoices = [
  { value: 'commit_only', label: 'Commit locally (no push)' },
  { value: 'pr_on_approve', label: 'Ask before pushing' },
  { value: 'auto_pr', label: 'Push when done' },
] as const;

interface StartFormProps {
  source: AgentSource | undefined;
  proposal: AgentProposal;
  defaults: AgentDefaults;
  initialMachineId?: string | undefined;
  initialDirectory?: string | undefined;
  initialWorkMode?: AgentWorkMode | undefined;
  onClose: () => void;
}

function StartForm({
  source,
  proposal,
  defaults,
  initialMachineId,
  initialDirectory,
  initialWorkMode,
  onClose,
}: StartFormProps) {
  const { id: workspaceId } = useWorkspace();
  const params = { workspaceId };
  const navigate = useNavigate();
  const projects = useQuery(hubQuery(listProjectsRoute, { params }));
  const machines = useQuery(hubQuery(listMachinesRoute, { params }));

  // Its change has a branch already, and it works in there.
  const onBranch = source?.kind === 'conflicts' || source?.kind === 'comments' ? source : undefined;
  const isLockedToProject =
    onBranch !== undefined || source?.kind === 'project' || source?.kind === 'findings';
  const isForFix = source?.kind === 'fix';

  const [locationMode, setLocationMode] = useState<AgentLocationMode>(() =>
    isLockedToProject ? 'project' : isForFix ? 'directory' : defaults.locationMode,
  );
  const [workMode, setWorkMode] = useState<AgentWorkMode>(
    () => initialWorkMode ?? defaults.workMode,
  );
  // The choice counts for this start. The saved one is for tickets, and other starts only commit.
  const [prPolicy, setPrPolicy] = useState<AgentPrPolicy>(
    (source?.kind === 'ticket' ? defaults : defaultAgentDefaults).prPolicy,
  );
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

  const mustCommit = onBranch !== undefined && (!proposal.guidelines || workMode === 'work');
  const allowedPermissions = permissionsFor(tool, mustCommit);
  const permissions = allowedPermissions.includes(wanted) ? wanted : 'manual';

  // Only the user's own words are kept, and those for analysing apart from those for working.
  const purpose = initialWorkMode === 'plan' ? '.plan' : '';
  const draft = useDraft(
    `new-agent.${workspaceId}.${source ? JSON.stringify(source) : 'any'}${purpose}`,
    proposal.prompt,
  );

  const returnTo = useLocation({ select: ({ href }) => href });
  function openAgent(agentId: string) {
    draft.discard();
    onClose();
    void navigate({
      to: '/w/$workspaceId/agents/$agentId',
      params: { workspaceId, agentId },
      search: { from: returnTo },
    });
  }
  const start = useHubMutation(startAgentRoute, ({ id }) => openAgent(id));
  // The same one for each try, so that the hub takes it only once.
  const [sentId] = useState(randomId);
  const send = useHubMutation(sendCommentsRoute);

  const allProjects = projects.data?.projects ?? [];
  const allKnownMachines = machines.data?.machines ?? [];
  const matchedProject =
    allProjects.find(({ id }) => id === chosenProject) ??
    (allProjects.length === 1 && !onBranch ? allProjects[0] : undefined);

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

  const place = useBranchPlace(onBranch, machine?.id);
  /** One that is on the branch already, and gets the comments instead of a second one. */
  const present = source?.kind === 'comments' ? place.data?.agent : undefined;
  const effectiveDirectory = directoryInput.trim();
  const isBareHome = locationMode === 'directory' && effectiveDirectory === '~';
  const worktree = proposal.needsWorktree || (wantsWorktree && !isBareHome);
  const isLoaded = projects.data !== undefined && machines.data !== undefined;
  const problem = start.error ?? send.error ?? projects.error ?? machines.error;

  function handleWorkModeChange(nextMode: AgentWorkMode) {
    setWorkMode(nextMode);
    if (nextMode === 'plan' && agentTools[tool].permissions.includes('plan')) {
      setPermissions('plan');
    } else if (nextMode === 'work' && wanted === 'plan') {
      setPermissions(defaults.choices[tool]?.permissions ?? 'manual');
    }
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
    if (present && source?.kind === 'comments') {
      const { changeId, threadIds } = source;
      send.mutate(
        {
          params: { workspaceId, changeId },
          body: { agentId: present.id, threadIds, text: draft.text, promptId: sentId },
        },
        { onSuccess: () => openAgent(present.id) },
      );
      return;
    }
    const resolvedModel = model.customMode
      ? validateModelInput(model.customText).value
      : model.model;
    const told = proposal.guidelines ? { workMode, prPolicy } : {};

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
          ...told,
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
        ...told,
      },
    });
  }

  const guidelines =
    proposal.guidelines &&
    (workMode === 'plan' ? proposal.guidelines.plan : proposal.guidelines.work[prPolicy]);

  const canSubmit =
    machine !== undefined &&
    (locationMode === 'project' ? matchedProject !== undefined : effectiveDirectory !== '') &&
    draft.text.trim() !== '' &&
    model.modelError === undefined &&
    (!onBranch || Boolean(place.data));

  const prompt = (
    <TextArea
      label="Prompt"
      placeholder={
        workMode === 'plan' ? 'What should it analyse and explain concisely?' : 'What should it do?'
      }
      value={draft.text}
      onChange={(event) => draft.change(event.target.value)}
      {...(!onBranch && { 'data-focus-first': true })}
    />
  );

  const rules = guidelines && !present && <p className={styles.guidelines}>{guidelines}</p>;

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
            disabled={!canSubmit}
            pending={start.isPending || send.isPending}
            onClick={submit}
          >
            {present ? 'Send to the agent' : 'Start agent'}
          </Button>
        </>
      }
    >
      <div className={styles.start}>
        {proposal.note && <Notice kind="warning" title={proposal.note} />}

        {guidelines && !present && (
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
            {workMode === 'work' && (
              <Select
                label={onBranch ? 'Commit & push' : 'Commit & PR'}
                hint={
                  prPolicy === 'auto_pr'
                    ? onBranch
                      ? 'The agent will push to the branch of this change without asking you.'
                      : 'The agent will push and open a pull request without asking you.'
                    : undefined
                }
                value={prPolicy}
                onChange={setPrPolicy}
                options={onBranch ? pushChoices : prChoices}
              />
            )}
          </div>
        )}

        {!onBranch && prompt}
        {!onBranch && rules}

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
            {onBranch && allProjects.length > 0 && !matchedProject && (
              <p>
                Its repository is not one of your projects yet.{' '}
                <TextLink>
                  <Link to="/w/$workspaceId/projects" params={params}>
                    Add it as a project first
                  </Link>
                </TextLink>
              </p>
            )}
            {allProjects.length > 0 && !onBranch && source?.kind !== 'project' && (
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

        {onBranch ? (
          <>
            {machine && (
              <BranchPlace
                place={place}
                device={machine.device}
                prPolicy={
                  workMode === 'plan' ? null : proposal.guidelines ? prPolicy : 'commit_only'
                }
              />
            )}
            {problem && <Notice kind="error" title={problem.message} />}
            {matchedProject && source?.kind === 'conflicts' && (
              <ConflictRules projectId={matchedProject.id} />
            )}
            {prompt}
            {rules}
          </>
        ) : (
          !isBareHome && (
            <Checkbox
              label="Work in a new worktree"
              hint={
                proposal.needsWorktree
                  ? "It starts from the change's own branch, so your checkout stays as it is."
                  : 'Its own folder and branch inside Git, apart from yours. In a folder without Git it works in the folder itself.'
              }
              checked={worktree}
              disabled={proposal.needsWorktree}
              onChange={(event) => setWorktree(event.target.checked)}
            />
          )
        )}

        {!present && (
          <>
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
              mustCommit={mustCommit}
              value={permissions}
              onChange={setPermissions}
            />
          </>
        )}
        {!onBranch && problem && <Notice kind="error" title={problem.message} />}
      </div>
    </Dialog>
  );
}
