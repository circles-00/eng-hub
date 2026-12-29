import {
  findReviewToolsRoute,
  type Machine,
  type ReviewSettings,
  type ReviewTool,
  readReviewSettingsRoute,
  reviewToolNames,
  type StartAiReview,
} from '@eng/contracts';
import { Button, ButtonLink, Dialog, Notice, Select } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Play, RefreshCw } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { type ModelFieldState, ModelFields } from './model-fields';
import {
  choiceForTool,
  machineToolStatus,
  usableToolsOn,
  validateModelInput,
} from './review-tools';

export interface MachineWarning {
  title: string;
  body?: string;
  blocks?: boolean;
}

interface StartAiReviewDialogProps {
  workspaceId: string;
  title: string;
  machines: Machine[];
  loadingMachines?: boolean;
  initialMachineId?: string | undefined;
  machineWarning?: (machineId: string) => MachineWarning | undefined;
  confirmLabel?: (machineId: string | undefined) => string;
  pending: boolean;
  error: string | undefined;
  onClose: () => void;
  onStart: (choice: StartAiReview) => void;
}

/** Focused sheet/dialog for starting one or several AI reviews without changing workspace settings. */
export function StartAiReviewDialog({
  workspaceId,
  title,
  machines,
  loadingMachines = false,
  initialMachineId,
  machineWarning,
  confirmLabel,
  pending,
  error,
  onClose,
  onStart,
}: StartAiReviewDialogProps) {
  const settingsQuery = useQuery(hubQuery(readReviewSettingsRoute, { params: { workspaceId } }));

  if (!loadingMachines && machines.length === 0) {
    return (
      <Dialog
        title={title}
        open
        onOpenChange={(open) => !open && onClose()}
        actions={<Button onClick={onClose}>Cancel</Button>}
      >
        <p>
          No machines are connected to this workspace yet.{' '}
          <ButtonLink
            variant="quiet"
            link={<Link to="/w/$workspaceId/machines" params={{ workspaceId }} />}
          >
            Go to Machines
          </ButtonLink>
        </p>
      </Dialog>
    );
  }

  if (loadingMachines || !settingsQuery.data) {
    return (
      <Dialog
        title={title}
        open
        onOpenChange={(open) => !open && onClose()}
        actions={<Button onClick={onClose}>Cancel</Button>}
      >
        <Loaded query={settingsQuery} label="Loading AI review settings">
          {() => <p className={layout.muted}>Loading machines...</p>}
        </Loaded>
      </Dialog>
    );
  }

  return (
    <StartAiReviewFormDialog
      key={workspaceId}
      workspaceId={workspaceId}
      title={title}
      settings={settingsQuery.data}
      machines={machines}
      initialMachineId={initialMachineId}
      machineWarning={machineWarning}
      confirmLabel={confirmLabel}
      pending={pending}
      error={error}
      onClose={onClose}
      onStart={onStart}
    />
  );
}

interface StartAiReviewFormDialogProps {
  workspaceId: string;
  title: string;
  settings: ReviewSettings;
  machines: Machine[];
  initialMachineId?: string | undefined;
  machineWarning?: ((machineId: string) => MachineWarning | undefined) | undefined;
  confirmLabel?: ((machineId: string | undefined) => string) | undefined;
  pending: boolean;
  error: string | undefined;
  onClose: () => void;
  onStart: (choice: StartAiReview) => void;
}

function initialModelState(settings: ReviewSettings, tool: ReviewTool): ModelFieldState {
  const choice = choiceForTool(settings, tool);
  return {
    model: choice.model,
    effort: choice.effort,
    customMode: false,
    customText: choice.model ?? '',
  };
}

function pickInitialMachine(
  machines: readonly Machine[],
  preferredId: string | undefined,
  defaultTool: ReviewTool,
): string | undefined {
  if (preferredId && machines.some((machine) => machine.id === preferredId)) return preferredId;
  const online = machines.filter((machine) => machine.online !== false);
  const pool = online.length > 0 ? online : machines;
  return (
    pool.find((machine) => machineToolStatus(machine, defaultTool).kind === 'ready')?.id ??
    pool[0]?.id
  );
}

function StartAiReviewFormDialog({
  workspaceId,
  title,
  settings,
  machines,
  initialMachineId,
  machineWarning,
  confirmLabel,
  pending,
  error,
  onClose,
  onStart,
}: StartAiReviewFormDialogProps) {
  const formId = useId();
  const checkTools = useHubMutation(findReviewToolsRoute);
  const [pickedMachineId, setPickedMachineId] = useState<string | undefined>(() =>
    pickInitialMachine(machines, initialMachineId, settings.tool),
  );
  const [tool, setTool] = useState<ReviewTool>(settings.tool);
  const [modelState, setModelState] = useState<ModelFieldState>(() =>
    initialModelState(settings, settings.tool),
  );

  const machine = machines.find((candidate) => candidate.id === pickedMachineId) ?? machines[0];
  const status = machine ? machineToolStatus(machine, tool) : undefined;
  const usable = machine ? usableToolsOn(machine) : [];
  const warning = machine ? machineWarning?.(machine.id) : undefined;
  const canStart = Boolean(
    machine &&
      machine.online !== false &&
      status?.kind === 'ready' &&
      !warning?.blocks &&
      !modelState.modelError,
  );

  function onSelectTool(nextTool: ReviewTool) {
    setTool(nextTool);
    setModelState(initialModelState(settings, nextTool));
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!machine || !canStart) return;
    let model = modelState.model;
    if (modelState.customMode) {
      const checked = validateModelInput(modelState.customText);
      if (checked.error) {
        setModelState((current) => ({ ...current, modelError: checked.error }));
        return;
      }
      model = checked.value;
    }
    onStart({
      machineId: machine.id,
      tool,
      model,
      effort: modelState.effort,
    });
  }

  const toolOptions = buildToolOptions(machine, tool, usable);
  const toolSelectDisabled = !machine || status?.kind === 'unchecked' || usable.length === 0;
  const submitLabel = confirmLabel ? confirmLabel(machine?.id) : 'Start AI review';

  return (
    <Dialog
      title={title}
      open
      onOpenChange={(open) => !open && onClose()}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="main"
            type="submit"
            form={formId}
            icon={Play}
            disabled={!canStart}
            pending={pending}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={onSubmit} noValidate>
        <Select
          label="Machine"
          value={machine?.id ?? ''}
          onChange={(id) => {
            checkTools.reset();
            setPickedMachineId(id);
          }}
          options={machines.map((item) => ({
            value: item.id,
            label: item.online === false ? `${item.device} (offline)` : item.device,
          }))}
        />

        {machine && machine.online === false && (
          <Notice kind="warning" title={`${machine.device} is offline`}>
            The review can't start until it is back online.
          </Notice>
        )}

        {warning && (
          <Notice kind="warning" title={warning.title}>
            {warning.body}
          </Notice>
        )}

        <Select
          label="Coding tool"
          value={tool}
          disabled={toolSelectDisabled}
          onChange={onSelectTool}
          options={toolOptions}
        />

        {machine && status?.kind === 'unchecked' && (
          <Notice
            kind="warning"
            title={`${machine.device} has not been checked for coding tools yet`}
            action={
              <Button
                icon={RefreshCw}
                pending={checkTools.isPending}
                onClick={() =>
                  checkTools.mutate({ params: { workspaceId, machineId: machine.id } })
                }
              >
                Check tools
              </Button>
            }
          >
            Check which coding tools are installed on {machine.device} before starting a review.
          </Notice>
        )}

        {machine && status?.kind === 'unavailable' && (
          <Notice
            kind="warning"
            title={status.reason}
            action={
              usable.length === 0 ? (
                <Button
                  icon={RefreshCw}
                  pending={checkTools.isPending}
                  onClick={() =>
                    checkTools.mutate({ params: { workspaceId, machineId: machine.id } })
                  }
                >
                  Check tools again
                </Button>
              ) : undefined
            }
          >
            {usable.length > 0
              ? 'Choose one of the tools installed on this machine, or switch to another machine.'
              : `No coding tool on ${machine.device} can run AI reviews yet.`}
          </Notice>
        )}

        {machine && status?.kind === 'ready' && status.warning && (
          <Notice kind="warning" title={status.warning} />
        )}

        {checkTools.error && <Notice kind="error" title={checkTools.error.message} />}

        {machine && status?.kind === 'ready' && (
          <ModelFields
            key={`${machine.id}:${tool}`}
            workspaceId={workspaceId}
            machine={machine}
            tool={tool}
            value={modelState}
            onChange={setModelState}
            showMachineHints={false}
          />
        )}

        <p className={layout.muted}>
          Changes here apply to this run only and leave workspace settings unchanged.
        </p>

        {error && <Notice kind="error" title={error} />}
      </form>
    </Dialog>
  );
}

function buildToolOptions(
  machine: Machine | undefined,
  selected: ReviewTool,
  usable: readonly { tool: ReviewTool }[],
): { value: ReviewTool; label: string; disabled?: boolean }[] {
  if (!machine?.tools) {
    return [
      {
        value: selected,
        label: machine
          ? `${reviewToolNames[selected]} (not checked on ${machine.device})`
          : reviewToolNames[selected],
        disabled: true,
      },
    ];
  }
  const options: { value: ReviewTool; label: string; disabled?: boolean }[] = usable.map(
    (item) => ({
      value: item.tool,
      label: reviewToolNames[item.tool],
    }),
  );
  if (!usable.some((item) => item.tool === selected)) {
    options.unshift({
      value: selected,
      label: `${reviewToolNames[selected]} (not available on ${machine.device})`,
      disabled: true,
    });
  }
  return options;
}
