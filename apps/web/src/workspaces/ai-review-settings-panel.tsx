import {
  listMachinesRoute,
  type Machine,
  type ReviewSettings,
  type ReviewTool,
  readReviewSettingsRoute,
  reviewToolNames,
  saveReviewSettingsRoute,
  type Workspace,
} from '@eng/contracts';
import { Button, ButtonLink, Notice, Panel, Select, StatusMark, Tabs } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { FixWithAgentButton } from '../agents/fix-with-agent-button';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { type ModelFieldState, ModelFields } from '../review/model-fields';
import {
  allReviewTools,
  choiceForTool,
  cleanReviewSettings,
  findToolOnMachine,
  formatEffort,
  pickModelMachine,
  validateModelInput,
} from '../review/review-tools';
import { canAgentFix } from '../review/tool-state';
import layout from '../shared/layout.module.css';
import navStyles from './settings-layout.module.css';

export function AiReviewSettingsPanel({ workspace }: { workspace: Workspace }) {
  const params = { workspaceId: workspace.id };
  const settingsQuery = useQuery(hubQuery(readReviewSettingsRoute, { params }));
  const machinesQuery = useQuery(hubQuery(listMachinesRoute, { params }));

  return (
    <Loaded query={settingsQuery} label="Loading AI review settings">
      {(settings) => (
        <AiReviewSettingsForm
          key={workspace.id}
          workspaceId={workspace.id}
          initial={settings}
          machines={machinesQuery.data?.machines ?? []}
        />
      )}
    </Loaded>
  );
}

interface AiReviewSettingsFormProps {
  workspaceId: string;
  initial: ReviewSettings;
  machines: Machine[];
}

function AiReviewSettingsForm({ workspaceId, initial, machines }: AiReviewSettingsFormProps) {
  const save = useHubMutation(saveReviewSettingsRoute);
  const [defaultTool, setDefaultTool] = useState<ReviewTool>(initial.tool);
  const [editingTool, setEditingTool] = useState<ReviewTool>(initial.tool);
  const [pickedMachineId, setPickedMachineId] = useState<string>();
  const [fieldsByTool, setFieldsByTool] = useState<Partial<Record<ReviewTool, ModelFieldState>>>(
    () => {
      const initialFields: Partial<Record<ReviewTool, ModelFieldState>> = {};
      for (const tool of allReviewTools) {
        const choice = choiceForTool(initial, tool);
        if (choice.model !== null || choice.effort !== null) {
          initialFields[tool] = {
            model: choice.model,
            effort: choice.effort,
            customMode: false,
            customText: choice.model ?? '',
          };
        }
      }
      return initialFields;
    },
  );

  function updateToolField(tool: ReviewTool, next: ModelFieldState) {
    save.reset();
    setFieldsByTool((current) => ({ ...current, [tool]: next }));
  }

  function onDefaultToolChange(tool: ReviewTool) {
    save.reset();
    setDefaultTool(tool);
    setEditingTool(tool);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const choices: ReviewSettings['choices'] = {};
    let firstInvalidTool: ReviewTool | undefined;
    const nextFields: Partial<Record<ReviewTool, ModelFieldState>> = { ...fieldsByTool };

    for (const tool of allReviewTools) {
      const state = fieldsByTool[tool];
      if (!state) continue;
      if (state.customMode) {
        const checked = validateModelInput(state.customText);
        if (checked.error) {
          nextFields[tool] = { ...state, modelError: checked.error };
          firstInvalidTool ??= tool;
          continue;
        }
        choices[tool] = { model: checked.value, effort: state.effort };
      } else {
        choices[tool] = { model: state.model, effort: state.effort };
      }
    }

    if (firstInvalidTool) {
      setFieldsByTool(nextFields);
      setEditingTool(firstInvalidTool);
      return;
    }

    const body = cleanReviewSettings({ tool: defaultTool, choices });
    save.mutate({ params: { workspaceId }, body });
  }

  const toolOptions = allReviewTools.map((tool) => ({
    value: tool,
    label: reviewToolNames[tool],
  }));

  return (
    <form className={layout.form} onSubmit={onSubmit} noValidate>
      <Panel title="AI reviews" flush>
        <div className={navStyles.tabBody}>
          <Select
            label="Default coding tool"
            hint="Pre-filled when starting an AI review. You can still pick another tool for a single run."
            value={defaultTool}
            onChange={onDefaultToolChange}
            options={toolOptions}
          />
        </div>

        <Tabs
          label="Coding tools for AI reviews"
          value={editingTool}
          onChange={setEditingTool}
          tabs={allReviewTools.map((tool) => {
            const state: ModelFieldState = fieldsByTool[tool] ?? {
              model: null,
              effort: null,
              customMode: false,
              customText: '',
            };
            const machine =
              (pickedMachineId && machines.find((item) => item.id === pickedMachineId)) ||
              pickModelMachine(machines, tool);
            const found = machine ? findToolOnMachine(machine, tool) : undefined;
            const effectiveModel = state.customMode ? state.customText.trim() || null : state.model;

            return {
              value: tool,
              label:
                tool === defaultTool ? `${reviewToolNames[tool]} (Default)` : reviewToolNames[tool],
              content: (
                <div className={navStyles.tabBody}>
                  <div className={navStyles.tabHeader}>
                    <div className={navStyles.tabMeta}>
                      {tool === defaultTool ? (
                        <StatusMark kind="success">Default review tool</StatusMark>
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
                        Saved: <code>{effectiveModel ?? 'Tool default'}</code>
                        {state.effort && ` · ${formatEffort(state.effort)} effort`}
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

                  {machine && found && (!found.canReview || found.problem) && (
                    <Notice
                      kind="warning"
                      title={
                        found.path === null
                          ? `${reviewToolNames[tool]} is not installed on ${machine.device}`
                          : `${reviewToolNames[tool]} needs attention for AI reviews on ${machine.device}`
                      }
                    >
                      {found.problem && <p>{found.problem}</p>}
                      {(found.path === null || canAgentFix(found)) && (
                        <div className={navStyles.fixActions}>
                          <FixWithAgentButton
                            machine={machine}
                            toolName={reviewToolNames[tool]}
                            problem={
                              found.problem ??
                              `${reviewToolNames[tool]} is not installed or ready for AI reviews on ${machine.device}.`
                            }
                          />
                        </div>
                      )}
                    </Notice>
                  )}

                  <ModelFields
                    key={`${tool}:${machine?.id ?? 'none'}`}
                    workspaceId={workspaceId}
                    machine={machine}
                    tool={tool}
                    value={state}
                    onChange={(next) => updateToolField(tool, next)}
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
            Save AI review settings
          </Button>
          {save.error && <Notice kind="error" title={save.error.message} />}
          {save.isSuccess && <Notice kind="info" title="AI review settings saved" />}
        </div>
      </Panel>
    </form>
  );
}
