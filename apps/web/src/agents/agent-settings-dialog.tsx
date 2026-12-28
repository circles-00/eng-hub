import {
  type Agent,
  type AgentPermissions,
  type AgentTool,
  agentTools,
  configureAgentRoute,
  listMachinesRoute,
} from '@eng/contracts';
import { Button, Dialog, Notice, Select } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Check, SquareTerminal } from 'lucide-react';
import { useState } from 'react';
import { hubQuery, useHubMutation } from '../hub/queries';
import { type ModelFieldState, ModelFields } from '../review/model-fields';
import { permissionWords } from './agent-words';
import styles from './agents.module.css';

interface AgentSettingsDialogProps {
  workspaceId: string;
  agent: Agent;
  onClose: () => void;
  onShowTerminal: () => void;
}

/** Changes the model and what it may do, where the hub started it. */
export function AgentSettingsDialog(props: AgentSettingsDialogProps) {
  const { workspaceId, agent, onClose, onShowTerminal } = props;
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

  if (outside) {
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
              icon={SquareTerminal}
              onClick={() => {
                onClose();
                onShowTerminal();
              }}
            >
              Show terminal
            </Button>
          </>
        }
      >
        <p>
          This session was started elsewhere, so the hub does not know what it may do and can't
          change it. {name} shows and changes both in its terminal, with the command /model for the
          model.
        </p>
      </Dialog>
    );
  }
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
        <PermissionsField
          tool={tool}
          mustCommit={agent.source?.kind === 'conflicts'}
          value={permissions}
          onChange={setPermissions}
        />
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

export const modelChoice = (model: string | null): ModelFieldState => ({
  model,
  effort: null,
  customMode: false,
  customText: model ?? '',
});

interface PermissionsFieldProps {
  tool: AgentTool;
  /** Leaves out those in which the tool can't commit. */
  mustCommit: boolean;
  value: AgentPermissions;
  onChange: (value: AgentPermissions) => void;
}

export const permissionsFor = (tool: AgentTool, mustCommit: boolean) =>
  agentTools[tool].permissions.filter(
    (each) => !mustCommit || !agentTools[tool].cannotCommit.includes(each),
  );

/** Not every tool can do all of them. */
export function PermissionsField({ tool, mustCommit, value, onChange }: PermissionsFieldProps) {
  return (
    <Select
      label="What it may do"
      hint={permissionWords[value].hint}
      options={permissionsFor(tool, mustCommit).map((each) => ({
        value: each,
        label: permissionWords[each].label,
      }))}
      value={value}
      onChange={onChange}
    />
  );
}
