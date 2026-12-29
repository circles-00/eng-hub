import {
  type AgentDefaults,
  type AgentTool,
  agentPrPolicySchema,
  agentToolSchema,
  agentTools,
  defaultAgentDefaults,
} from '@eng/contracts';
import { normalizeCheckoutPath } from '../machines/checkouts';
import type { WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';

const settingsId = 'settings';

export function readAgentDefaults({ agentSettings }: WorkspaceContext): AgentDefaults {
  const stored = agentSettings.find(settingsId);
  if (!stored) return defaultAgentDefaults;
  return {
    locationMode: stored.locationMode,
    defaultDirectory: normalizeCheckoutPath(stored.defaultDirectory) || '~',
    defaultWorktree: stored.defaultWorktree,
    workMode: stored.workMode,
    // Pushing is only for who chose it, so anything unclear means that it isn't allowed.
    prPolicy: agentPrPolicySchema.catch(defaultAgentDefaults.prPolicy).parse(stored.prPolicy),
    tool: stored.tool,
    choices: stored.choices,
  };
}

export function saveAgentDefaults(
  workspace: WorkspaceContext,
  input: AgentDefaults,
): Result<AgentDefaults> {
  const choices: AgentDefaults['choices'] = {};
  for (const tool of agentToolSchema.options) {
    const choice = input.choices[tool];
    if (!choice) continue;
    if (!agentTools[tool].permissions.includes(choice.permissions)) {
      return refused('invalid', `${agentTools[tool].name} does not support that permission level.`);
    }
    choices[tool] = {
      model: choice.model?.trim() || null,
      permissions: choice.permissions,
    };
  }

  const saved: AgentDefaults = {
    locationMode: input.locationMode,
    defaultDirectory: normalizeCheckoutPath(input.defaultDirectory) || '~',
    defaultWorktree: input.defaultWorktree,
    workMode: input.workMode,
    prPolicy: input.prPolicy,
    tool: input.tool,
    choices,
  };

  workspace.atomically(() => {
    workspace.agentSettings.save({ id: settingsId, ...saved });
    workspace.audit.record('agent_settings_changed', summarizeDefaults(saved.tool, saved));
  });

  return done(saved);
}

function summarizeDefaults(tool: AgentTool, settings: AgentDefaults): string {
  const modeLabel = settings.workMode === 'plan' ? 'plan mode' : 'work mode';
  const placeLabel =
    settings.locationMode === 'directory' ? `directory (${settings.defaultDirectory})` : 'project';
  return `${agentTools[tool].name}, ${placeLabel}, ${modeLabel}`;
}
