import {
  type Agent,
  type AgentPermissions,
  type AgentTool,
  agentTools,
  changePermissionsRoute,
  configureAgentRoute,
  listMachinesRoute,
  sendPromptRoute,
} from '@eng/contracts';
import { Button, Dialog, Notice, Select } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Check, Cpu } from 'lucide-react';
import { useState } from 'react';
import { hubQuery, useHubMutation } from '../hub/queries';
import { type ModelFieldState, ModelFields } from '../review/model-fields';
import { permissionText, permissionWords } from './agent-words';
import styles from './agents.module.css';
import type { SentPrompt } from './composer';
import { useAgentSettings } from './use-agent-settings';

interface AgentSettingsDialogProps {
  workspaceId: string;
  agent: Agent;
  onClose: () => void;
  onSent: (sent: SentPrompt) => void;
}

/** Changes the model and what it may do, where the hub started it. */
export function AgentSettingsDialog(props: AgentSettingsDialogProps) {
  const { workspaceId, agent, onClose } = props;
  const params = { workspaceId };
  const { tool, state, outside } = agent;
  const { name } = agentTools[tool];
  const machines = useQuery(hubQuery(listMachinesRoute, { params }));
  const machine = machines.data?.machines.find(({ id }) => id === agent.machineId);
  const [permissions, setPermissions] = useState(agent.permissions ?? 'manual');
  const [model, setModel] = useState(() => modelChoice(agent.model));
  const configure = useHubMutation(configureAgentRoute, onClose);
  const isStopped = state === 'stopped';
  const canChange = isStopped || state === 'idle' || state === 'done';
  const isSame = permissions === agent.permissions && model.model === agent.model;

  if (outside) return <OutsideSettings {...props} />;
  return (
    <Dialog
      title="Mode and model"
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="main"
            icon={Check}
            disabled={!canChange || isSame || model.modelError !== undefined}
            pending={configure.isPending}
            onClick={() =>
              configure.mutate({
                params: { workspaceId, agentId: agent.id },
                body: { permissions, model: model.model },
              })
            }
          >
            Use these
          </Button>
        </>
      }
    >
      <div className={styles.start}>
        <PermissionsField tool={tool} value={permissions} onChange={setPermissions} />
        <ModelFields
          workspaceId={workspaceId}
          machine={machine}
          tool={tool}
          value={model}
          onChange={setModel}
          hasEffort={false}
        />
        {canChange ? (
          <p>
            {isStopped
              ? 'It has these once you continue it.'
              : `${name} starts again with these and goes on with the same conversation. That takes a few seconds.`}
          </p>
        ) : (
          <Notice kind="info" title="It is at work">
            Stop what it does or wait until it is done. Then you can change this.
          </Notice>
        )}
        {configure.error && <Notice kind="error" title={configure.error.message} />}
      </div>
    </Dialog>
  );
}

/** For one that the hub did not start. Both change while it runs, and it is never started again. */
function OutsideSettings({ workspaceId, agent, onClose, onSent }: AgentSettingsDialogProps) {
  const params = { workspaceId, agentId: agent.id };
  const { tool, state } = agent;
  const { name, keepsModel } = agentTools[tool];
  const { query, settings } = useAgentSettings(workspaceId, agent);
  const [chosen, setChosen] = useState<AgentPermissions>();
  const change = useHubMutation(changePermissionsRoute);
  const send = useHubMutation(sendPromptRoute);
  const now = settings?.permissions ?? null;
  const known = now === 'anything' ? null : now;
  const wanted = chosen ?? known;
  const canChange = state === 'idle' || state === 'done';
  const isBusy = change.isPending || send.isPending;
  const problem = change.error ?? send.error ?? query.error;
  const options: { value: AgentPermissions | ''; label: string }[] = agentTools[
    tool
  ].permissions.map((value) => ({ value, label: permissionWords[value].label }));
  if (!known) options.unshift({ value: '', label: permissionText(now) });
  // The list then shows below the conversation, like whatever a command opens.
  const openModels = () =>
    send.mutate(
      { params, body: { text: '/model', when: 'in_turn', promptId: crypto.randomUUID() } },
      {
        onSuccess(answer) {
          onClose();
          onSent({ text: '/model', ...answer });
        },
      },
    );
  return (
    <Dialog
      title="Mode and model"
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button
            variant="main"
            icon={Check}
            disabled={!canChange || !wanted || wanted === now || isBusy}
            pending={change.isPending}
            onClick={() => wanted && change.mutate({ params, body: { permissions: wanted } })}
          >
            Change mode
          </Button>
        </>
      }
    >
      <div className={styles.start}>
        <p role="status">
          {query.isPending
            ? 'Reading what it runs with.'
            : `Now: ${permissionText(now)}, ${settings?.model ?? 'model not known'}.`}
        </p>
        {now === 'anything' && (
          <Notice kind="warning" title="It does everything without asking">
            Choose a mode to change that. This one is not offered here.
          </Notice>
        )}
        <Select
          label="What it may do"
          hint={
            wanted
              ? `${permissionWords[wanted].hint} It counts for this session only.`
              : 'The hub can’t tell what counts now. Your choice counts for this session only.'
          }
          options={options}
          value={wanted ?? ''}
          disabled={!canChange || isBusy}
          onChange={(value) => setChosen(value === '' ? undefined : value)}
        />
        <div className={styles.model}>
          <Button
            icon={Cpu}
            disabled={!canChange || isBusy}
            pending={send.isPending}
            onClick={openModels}
          >
            Choose another model
          </Button>
          <p>
            {keepsModel
              ? `${name} shows its list, and also uses your choice for new sessions from then on.`
              : `${name} shows its list. Your choice counts for this session only.`}
          </p>
        </div>
        {!canChange && (
          <Notice kind="info" title="It does not wait for you now">
            Stop what it does or wait until it is done. Then you can change this.
          </Notice>
        )}
        {problem && <Notice kind="error" title={problem.message} />}
      </div>
    </Dialog>
  );
}

export const modelChoice = (model: string | null): ModelFieldState => ({
  model,
  effort: null,
  customMode: false,
  customText: model ?? '',
});

interface PermissionsFieldProps {
  tool: AgentTool;
  value: AgentPermissions;
  onChange: (value: AgentPermissions) => void;
}

/** Not every tool can do all of them. */
export function PermissionsField({ tool, value, onChange }: PermissionsFieldProps) {
  return (
    <Select
      label="What it may do"
      hint={permissionWords[value].hint}
      options={agentTools[tool].permissions.map((each) => ({
        value: each,
        label: permissionWords[each].label,
      }))}
      value={value}
      onChange={onChange}
    />
  );
}
