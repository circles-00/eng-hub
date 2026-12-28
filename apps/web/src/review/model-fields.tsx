import {
  listReviewModelsRoute,
  type Machine,
  type ReviewTool,
  reviewToolNames,
} from '@eng/contracts';
import { Button, Notice, Select, TextField } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { hubQuery } from '../hub/queries';
import styles from './model-fields.module.css';
import {
  effortsForModel,
  findToolOnMachine,
  formatEffort,
  validateModelInput,
} from './review-tools';

const CUSTOM = '__custom__';

export interface ModelFieldState {
  model: string | null;
  effort: string | null;
  customMode: boolean;
  customText: string;
  modelError?: string | undefined;
}

interface ModelFieldsProps {
  workspaceId: string;
  machine: Machine | undefined;
  tool: ReviewTool;
  value: ModelFieldState;
  onChange: (next: ModelFieldState) => void;
  disabled?: boolean;
  /** Whether to tell the user why models cannot be loaded from the machine. */
  showMachineHints?: boolean;
  /** Whether how hard it thinks can be chosen too. */
  hasEffort?: boolean;
}

/** Picks a tool's model (from the machine's list or typed) and effort (when the model has one). */
export function ModelFields({
  workspaceId,
  machine,
  tool,
  value,
  onChange,
  disabled = false,
  showMachineHints = true,
  hasEffort = true,
}: ModelFieldsProps) {
  const found = machine ? findToolOnMachine(machine, tool) : undefined;
  const knownMissing = found?.path === null;
  const isOffline = machine?.online === false;
  const canQuery = machine !== undefined && !isOffline && !knownMissing && !disabled;

  const modelsQuery = useQuery({
    ...hubQuery(listReviewModelsRoute, {
      params: { workspaceId, machineId: machine?.id ?? '', tool },
    }),
    enabled: canQuery,
    staleTime: 5 * 60_000,
    retry: false,
  });

  const models = canQuery ? (modelsQuery.data?.models ?? []) : [];
  const hasList = models.length > 0;
  const isCustom =
    value.customMode ||
    (value.model !== null && hasList && !models.some((item) => item.id === value.model));
  const selectValue = isCustom ? CUSTOM : (value.model ?? '');
  const typedText = value.customMode ? value.customText : (value.model ?? '');

  const availableEfforts = effortsForModel(models, isCustom ? null : value.model, isCustom);
  const effortChoices =
    value.effort && !availableEfforts.includes(value.effort)
      ? [...availableEfforts, value.effort]
      : availableEfforts;

  function onSelectModel(chosen: string) {
    if (chosen === '') {
      const nextEfforts = effortsForModel(models, null, false);
      const nextEffort = value.effort && nextEfforts.includes(value.effort) ? value.effort : null;
      onChange({
        model: null,
        effort: nextEffort,
        customMode: false,
        customText: '',
        modelError: undefined,
      });
      return;
    }
    if (chosen === CUSTOM) {
      onChange({
        ...value,
        customMode: true,
        customText: value.customMode ? value.customText : (value.model ?? ''),
        modelError: undefined,
      });
      return;
    }
    const matched = models.find((item) => item.id === chosen);
    const nextEffort =
      value.effort && matched?.efforts.includes(value.effort) ? value.effort : null;
    onChange({
      model: chosen,
      effort: nextEffort,
      customMode: false,
      customText: chosen,
      modelError: undefined,
    });
  }

  function onTypeModel(raw: string) {
    const checked = validateModelInput(raw);
    onChange({
      model: checked.error ? value.model : checked.value,
      effort: value.effort,
      customMode: true,
      customText: raw,
      modelError: checked.error,
    });
  }

  return (
    <div className={styles.group}>
      {showMachineHints && !machine && (
        <p className={styles.status}>
          No machine is connected yet. Leave blank to use {reviewToolNames[tool]}'s default, or type
          a model name.
        </p>
      )}
      {showMachineHints && machine && isOffline && (
        <Notice kind="warning" title={`${machine.device} is offline`}>
          Models can't be read while it is offline. You can still type a model name.
        </Notice>
      )}
      {showMachineHints && machine && !isOffline && knownMissing && (
        <p className={styles.status}>
          {reviewToolNames[tool]} is not installed on {machine.device}. You can still type a model
          name.
        </p>
      )}
      {canQuery && modelsQuery.isFetching && !hasList && (
        <p className={styles.status} role="status">
          Reading models from {machine.device}...
        </p>
      )}
      {canQuery && modelsQuery.error && (
        <Notice
          kind="warning"
          title={modelsQuery.error.message}
          action={
            <Button
              icon={RefreshCw}
              pending={modelsQuery.isFetching}
              onClick={() => void modelsQuery.refetch()}
            >
              Try again
            </Button>
          }
        >
          You can still type a model name below.
        </Notice>
      )}

      {hasList ? (
        <>
          <Select
            label="Model"
            value={selectValue}
            disabled={disabled}
            onChange={onSelectModel}
            options={[
              { value: '', label: 'Tool default' },
              ...models.map((item) => ({
                value: item.id,
                label: item.name === item.id ? item.id : `${item.name} (${item.id})`,
              })),
              { value: CUSTOM, label: 'Custom model...' },
            ]}
          />
          {isCustom && (
            <TextField
              label="Custom model name"
              value={typedText}
              disabled={disabled}
              placeholder="e.g. claude-sonnet-4-6"
              hint="Leave blank to use the tool's own default."
              error={value.modelError}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => onTypeModel(event.target.value)}
            />
          )}
        </>
      ) : (
        <TextField
          label="Model"
          value={typedText}
          disabled={disabled}
          placeholder="Tool default"
          hint="Leave blank to use the tool's own default, or type a model name."
          error={value.modelError}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => onTypeModel(event.target.value)}
        />
      )}

      {hasEffort && effortChoices.length > 0 && (
        <Select
          label="Effort"
          value={value.effort ?? ''}
          disabled={disabled}
          onChange={(effort) => onChange({ ...value, effort: effort === '' ? null : effort })}
          options={[
            { value: '', label: 'Tool default' },
            ...effortChoices.map((effort) => ({ value: effort, label: formatEffort(effort) })),
          ]}
        />
      )}
    </div>
  );
}
