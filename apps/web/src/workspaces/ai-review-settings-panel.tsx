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
import { Button, ButtonLink, Notice, Panel, Select } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { type ModelFieldState, ModelFields } from '../review/model-fields';
import {
  allReviewTools,
  choiceForTool,
  cleanReviewSettings,
  formatEffort,
  pickModelMachine,
  validateModelInput,
} from '../review/review-tools';
import layout from '../shared/layout.module.css';
import styles from './ai-review-settings-panel.module.css';

export function AiReviewSettingsPanel({ workspace }: { workspace: Workspace }) {
  const params = { workspaceId: workspace.id };
  const settingsQuery = useQuery(hubQuery(readReviewSettingsRoute, { params }));
  const machinesQuery = useQuery(hubQuery(listMachinesRoute, { params }));

  return (
    <Panel title="AI reviews">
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
    </Panel>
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

  const currentField: ModelFieldState = fieldsByTool[editingTool] ?? {
    model: null,
    effort: null,
    customMode: false,
    customText: '',
  };

  const machine =
    (pickedMachineId && machines.find((item) => item.id === pickedMachineId)) ||
    pickModelMachine(machines, editingTool);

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

  const configuredTools = allReviewTools.filter((tool) => {
    const state = fieldsByTool[tool];
    if (!state) return false;
    const effectiveModel = state.customMode ? state.customText.trim() || null : state.model;
    return effectiveModel !== null || state.effort !== null;
  });

  const toolOptions = allReviewTools.map((tool) => ({
    value: tool,
    label: reviewToolNames[tool],
  }));

  return (
    <form className={layout.form} onSubmit={onSubmit} noValidate>
      <Select
        label="Default coding tool"
        hint="Pre-filled when starting an AI review. You can still pick another tool for a single run."
        value={defaultTool}
        onChange={onDefaultToolChange}
        options={toolOptions}
      />

      <div className={styles.divider}>
        <p className={styles.sectionTitle}>Default model per tool</p>
        <Select
          label="Tool to configure"
          value={editingTool}
          onChange={setEditingTool}
          options={toolOptions}
        />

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

        <ModelFields
          key={`${editingTool}:${machine?.id ?? 'none'}`}
          workspaceId={workspaceId}
          machine={machine}
          tool={editingTool}
          value={currentField}
          onChange={(next) => updateToolField(editingTool, next)}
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

      {configuredTools.length > 0 && (
        <div className={styles.summary}>
          <p className={styles.sectionTitle}>Saved defaults by tool</p>
          <ul className={styles.summaryList} aria-label="Configured tool defaults">
            {configuredTools.map((tool) => {
              const state = fieldsByTool[tool];
              const modelName = state?.customMode
                ? state.customText.trim() || null
                : (state?.model ?? null);
              const effortName = state?.effort ?? null;
              return (
                <li key={tool} className={styles.summaryItem}>
                  <span className={styles.summaryLabel}>
                    <span className={styles.toolName}>{reviewToolNames[tool]}</span>
                    {modelName ? (
                      <code>{modelName}</code>
                    ) : (
                      <span className={styles.effort}>Tool default</span>
                    )}
                    {effortName && (
                      <span className={styles.effort}>· {formatEffort(effortName)} effort</span>
                    )}
                  </span>
                  {tool !== editingTool && (
                    <Button variant="quiet" onClick={() => setEditingTool(tool)}>
                      Edit
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {save.error && <Notice kind="error" title={save.error.message} />}
      {save.isSuccess && <Notice kind="info" title="AI review settings saved" />}
      <Button type="submit" pending={save.isPending}>
        Save AI review settings
      </Button>
    </form>
  );
}
