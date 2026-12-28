import {
  type Agent,
  type AgentPermissions,
  type AgentSettings,
  type AgentState,
  agentTools,
} from '@eng/contracts';
import { StatusMark } from '@eng/ui';
import type { ComponentProps } from 'react';

const states: Record<AgentState, [ComponentProps<typeof StatusMark>['kind'], string]> = {
  needs_you: ['attention', 'Needs you'],
  unclear: ['attention', 'Look at it'],
  done: ['success', 'Done'],
  starting: ['progress', 'Starting'],
  working: ['progress', 'Working'],
  idle: ['idle', 'Idle'],
  offline: ['off', 'Offline'],
  stopped: ['idle', 'Stopped'],
};

export function AgentStateMark({ state }: { state: AgentState }) {
  const [kind, text] = states[state];
  return <StatusMark kind={kind}>{text}</StatusMark>;
}

export const needsUser = ({ state }: Pick<Agent, 'state'>) =>
  state === 'needs_you' || state === 'unclear' || state === 'done';

/** What the user should look at comes first, and in that what changed last. */
export function inOrder(agents: readonly Agent[]): Agent[] {
  const order = Object.keys(states);
  return agents.toSorted(
    (a, b) =>
      order.indexOf(a.state) - order.indexOf(b.state) || b.changedAt.localeCompare(a.changedAt),
  );
}

export const permissionWords: Record<AgentPermissions, { label: string; hint: string }> = {
  plan: { label: 'Only plan', hint: 'It reads and proposes. It changes nothing.' },
  manual: {
    label: 'Ask first',
    hint: 'It asks before it changes a file or runs a command that could.',
  },
  acceptEdits: {
    label: 'Edit files freely',
    hint: 'It changes files in its folder without asking, and asks before other commands.',
  },
  auto: {
    label: 'Decide by itself',
    hint: 'It works without asking, within the limits of its tool. Use it for work you trust it with.',
  },
};

export function permissionText(permissions: AgentSettings['permissions']): string {
  if (permissions === null) return 'Mode not known';
  return permissions === 'anything' ? 'Never asks' : permissionWords[permissions].label;
}

/** Where it works, and with which tool. */
export const placeOf = ({ tool, repository, folder, device }: Agent) =>
  `${agentTools[tool].name} in ${repository ?? folder ?? 'an unknown folder'} on ${device}`;
