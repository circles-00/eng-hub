import {
  type AgentDefaults,
  type AgentLocationMode,
  type AgentPermissions,
  type AgentPrPolicy,
  type AgentTool,
  type AgentWorkMode,
  agentToolSchema,
  agentTools,
  listMachinesRoute,
  listProjectsRoute,
  type Machine,
  readAgentDefaultsRoute,
  saveAgentDefaultsRoute,
} from '@eng/contracts';
import {
  Button,
  ButtonLink,
  Checkbox,
  Notice,
  Panel,
  Select,
  StatusMark,
  Tabs,
  TextField,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { modelChoice, PermissionsField } from '../agents/agent-settings-dialog';
import { permissionWords } from '../agents/agent-words';
import { FixWithAgentButton } from '../agents/fix-with-agent-button';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { type ModelFieldState, ModelFields } from '../review/model-fields';
import { findToolOnMachine, pickModelMachine, validateModelInput } from '../review/review-tools';
import layout from '../shared/layout.module.css';
import { useWorkspace } from '../shell/workspace';
import { SettingsLayout } from './settings-layout';
import navStyles from './settings-layout.module.css';

const allAgentTools = agentToolSchema.options;

export function AgentSettingsPage() {
  const workspace = useWorkspace();
  const params = { workspaceId: workspace.id };
  const defaultsQuery = useQuery(hubQuery(readAgentDefaultsRoute, { params }));
  const machinesQuery = useQuery(hubQuery(listMachinesRoute, { params }));
  const projectsQuery = useQuery(hubQuery(listProjectsRoute, { params }));

  const knownFolders = [
    ...new Set(
      (projectsQuery.data?.projects ?? []).flatMap((project) => Object.values(project.checkouts)),
    ),
  ];

  return (
    <SettingsLayout title="Agent settings" section="agents">
      {workspace.archived ? (
        <Panel>
          <p>Restore this workspace to change its agent defaults.</p>
        </Panel>
      ) : (
        <Loaded query={defaultsQuery} label="Loading agent settings">
          {(defaults) => (
            <AgentSettingsForm
              key={workspace.id}
              workspaceId={workspace.id}
              initial={defaults}
              machines={machinesQuery.data?.machines ?? []}
              knownFolders={knownFolders}
            />
          )}
        </Loaded>
      )}
    </SettingsLayout>
  );
}

interface PerToolFormState {
  model: ModelFieldState;
  permissions: AgentPermissions;
}

function AgentSettingsForm({
  workspaceId,
  initial,
  machines,
  knownFolders,
}: {
  workspaceId: string;
  initial: AgentDefaults;
  machines: Machine[];
  knownFolders: string[];
}) {
  const save = useHubMutation(saveAgentDefaultsRoute);
  const [locationMode, setLocationMode] = useState<AgentLocationMode>(initial.locationMode);
  const [defaultDirectory, setDefaultDirectory] = useState(initial.defaultDirectory);
  const [defaultWorktree, setDefaultWorktree] = useState(initial.defaultWorktree);
  const [workMode, setWorkMode] = useState<AgentWorkMode>(initial.workMode);
  const [prPolicy, setPrPolicy] = useState<AgentPrPolicy>(initial.prPolicy);
  const [defaultTool, setDefaultTool] = useState<AgentTool>(initial.tool);
  const [activeTab, setActiveTab] = useState<AgentTool>(initial.tool);
  const [pickedMachineId, setPickedMachineId] = useState<string>();
  const [byTool, setByTool] = useState<Record<AgentTool, PerToolFormState>>(() => {
    const entries = {} as Record<AgentTool, PerToolFormState>;
    for (const tool of allAgentTools) {
      const saved = initial.choices[tool];
      const fallbackPerm: AgentPermissions = 'manual';
      entries[tool] = {
        model: modelChoice(saved?.model ?? null),
        permissions:
          saved && agentTools[tool].permissions.includes(saved.permissions)
            ? saved.permissions
            : fallbackPerm,
      };
    }
    return entries;
  });

  function updateTool(tool: AgentTool, patch: Partial<PerToolFormState>) {
    save.reset();
    setByTool((current) => ({
      ...current,
      [tool]: { ...current[tool], ...patch },
    }));
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const choices: AgentDefaults['choices'] = {};
    let firstInvalid: AgentTool | undefined;
    const nextByTool = { ...byTool };

    for (const tool of allAgentTools) {
      const state = byTool[tool];
      if (state.model.customMode) {
        const checked = validateModelInput(state.model.customText);
        if (checked.error) {
          nextByTool[tool] = {
            ...state,
            model: { ...state.model, modelError: checked.error },
          };
          firstInvalid ??= tool;
          continue;
        }
        choices[tool] = { model: checked.value, permissions: state.permissions };
      } else {
        choices[tool] = { model: state.model.model, permissions: state.permissions };
      }
    }

    if (firstInvalid) {
      setByTool(nextByTool);
      setActiveTab(firstInvalid);
      return;
    }

    save.mutate({
      params: { workspaceId },
      body: {
        locationMode,
        defaultDirectory: defaultDirectory.trim() || '~',
        defaultWorktree,
        workMode,
        prPolicy,
        tool: defaultTool,
        choices,
      },
    });
  }

  return (
    <form className={layout.form} onSubmit={onSubmit} noValidate>
      <Panel title="Where and how agents start">
        <div className={layout.form}>
          <Select
            label="Default starting place"
            hint="Directory starts in a folder you choose (pre-filled with your default directory). You can still switch between Directory and Project on any single run."
            value={locationMode}
            onChange={(value) => {
              save.reset();
              setLocationMode(value);
            }}
            options={[
              { value: 'directory', label: 'Directory (recommended)' },
              { value: 'project', label: 'Project' },
            ]}
          />

          <TextField
            label="Default directory"
            hint="Used as the starting folder when Directory is selected (for example ~/CodingProjects or ~/CodingProjects/app)."
            value={defaultDirectory}
            placeholder="~/CodingProjects"
            onChange={(event) => {
              save.reset();
              setDefaultDirectory(event.target.value);
            }}
          />

          {knownFolders.length > 0 && (
            <div className={navStyles.tabMeta}>
              <span>Known checkouts:</span>
              {knownFolders.slice(0, 5).map((folder) => (
                <Button
                  key={folder}
                  variant="quiet"
                  onClick={() => {
                    save.reset();
                    setDefaultDirectory(folder);
                  }}
                >
                  {folder}
                </Button>
              ))}
            </div>
          )}

          <Checkbox
            label="Start in a new Git worktree by default"
            hint="Creates an isolated worktree and branch when starting inside a Git repository."
            checked={defaultWorktree}
            onChange={(event) => {
              save.reset();
              setDefaultWorktree(event.target.checked);
            }}
          />

          <Select
            label="Default mode of working"
            hint="Work starts implementing right away following AGENTS.md. Analyse & plan explains the ticket concisely without making edits."
            value={workMode}
            onChange={(value) => {
              save.reset();
              setWorkMode(value);
            }}
            options={[
              { value: 'work', label: 'Work — implement following AGENTS.md' },
              { value: 'plan', label: 'Analyse & plan — concise ticket breakdown' },
            ]}
          />

          <Select
            label="Commits and pull requests in Work mode"
            hint="Controls what ticket prompts instruct the agent to do after checks pass."
            value={prPolicy}
            onChange={(value) => {
              save.reset();
              setPrPolicy(value);
            }}
            options={[
              { value: 'commit_only', label: 'Commit locally without opening a PR' },
              { value: 'pr_on_approve', label: 'Commit locally, ask before opening a PR' },
              { value: 'auto_pr', label: 'Commit, push and open a PR automatically' },
            ]}
          />

          <Select
            label="Default coding tool"
            hint="Pre-selected when starting an agent."
            value={defaultTool}
            onChange={(tool) => {
              save.reset();
              setDefaultTool(tool);
              setActiveTab(tool);
            }}
            options={allAgentTools.map((tool) => ({
              value: tool,
              label: agentTools[tool].name,
            }))}
          />
        </div>
      </Panel>

      <Panel title="Per-agent configuration" flush>
        <Tabs
          label="Coding tools"
          value={activeTab}
          onChange={setActiveTab}
          tabs={allAgentTools.map((tool) => {
            const state = byTool[tool];
            const machine =
              (pickedMachineId && machines.find((item) => item.id === pickedMachineId)) ||
              pickModelMachine(machines, tool);
            const found = machine ? findToolOnMachine(machine, tool) : undefined;
            const effectiveModel = state.model.customMode
              ? state.model.customText.trim() || null
              : state.model.model;

            return {
              value: tool,
              label:
                tool === defaultTool ? `${agentTools[tool].name} (Default)` : agentTools[tool].name,
              content: (
                <div className={navStyles.tabBody}>
                  <div className={navStyles.tabHeader}>
                    <div className={navStyles.tabMeta}>
                      {tool === defaultTool ? (
                        <StatusMark kind="success">Default agent tool</StatusMark>
                      ) : (
                        <Button
                          variant="quiet"
                          onClick={() => {
                            save.reset();
                            setDefaultTool(tool);
                          }}
                        >
                          Set as default tool
                        </Button>
                      )}
                      <span>
                        Saved: <code>{effectiveModel ?? 'Tool default'}</code> ·{' '}
                        {permissionWords[state.permissions].label}
                      </span>
                    </div>
                  </div>

                  {machines.length > 1 && machine && (
                    <Select
                      label="Read models from"
                      value={machine.id}
                      onChange={setPickedMachineId}
                      options={machines.map((item) => ({
                        value: item.id,
                        label: item.online === false ? `${item.device} (offline)` : item.device,
                      }))}
                    />
                  )}

                  {machine && found && (found.path === null || found.signedIn === false) && (
                    <Notice
                      kind="warning"
                      title={
                        found.path === null
                          ? `${agentTools[tool].name} was not detected on ${machine.device}`
                          : `${agentTools[tool].name} is not signed in on ${machine.device}`
                      }
                    >
                      {found.problem && <p>{found.problem}</p>}
                      <div className={navStyles.fixActions}>
                        <FixWithAgentButton
                          machine={machine}
                          toolName={agentTools[tool].name}
                          problem={
                            found.problem ??
                            (found.path === null
                              ? `${agentTools[tool].name} is not installed or not in PATH on ${machine.device}.`
                              : `${agentTools[tool].name} is not signed in on ${machine.device}.`)
                          }
                        />
                      </div>
                    </Notice>
                  )}

                  <ModelFields
                    key={`${tool}:${machine?.id ?? 'none'}`}
                    workspaceId={workspaceId}
                    machine={machine}
                    tool={tool}
                    value={state.model}
                    onChange={(nextModel) => updateTool(tool, { model: nextModel })}
                    hasEffort={false}
                  />

                  <PermissionsField
                    tool={tool}
                    mustCommit={false}
                    value={state.permissions}
                    onChange={(permissions) => updateTool(tool, { permissions })}
                  />

                  {machines.length === 0 && (
                    <div>
                      <ButtonLink
                        variant="quiet"
                        link={<Link to="/w/$workspaceId/machines" params={{ workspaceId }} />}
                      >
                        Add a machine in Machines
                      </ButtonLink>
                    </div>
                  )}
                </div>
              ),
            };
          })}
        />
        <div className={navStyles.panelFooter}>
          <Button variant="main" type="submit" pending={save.isPending}>
            Save agent settings
          </Button>
          {save.error && <Notice kind="error" title={save.error.message} />}
          {save.isSuccess && <Notice kind="info" title="Agent settings saved" />}
        </div>
      </Panel>
    </form>
  );
}
