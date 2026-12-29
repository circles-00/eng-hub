import { z } from 'zod';
import { agentPermissionsSchema, agentToolSchema } from './agents';
import { modelSchema } from './review-tools';
import type { RouteContract } from './route';

export const agentLocationModeSchema = z.enum(['directory', 'project']);
export type AgentLocationMode = z.infer<typeof agentLocationModeSchema>;

export const agentWorkModeSchema = z.enum(['work', 'plan']);
export type AgentWorkMode = z.infer<typeof agentWorkModeSchema>;

export const agentPrPolicySchema = z.enum(['commit_only', 'pr_on_approve', 'auto_pr']);
export type AgentPrPolicy = z.infer<typeof agentPrPolicySchema>;

export const directoryPathSchema = z
  .string()
  .trim()
  .max(1_000, 'This directory path is too long.')
  .refine((value) => !value.includes('\0') && !value.includes('\n'), 'Invalid directory path.');

export const agentToolChoiceSchema = z.object({
  model: modelSchema.nullable(),
  permissions: agentPermissionsSchema,
});

export type AgentToolChoice = z.infer<typeof agentToolChoiceSchema>;

export const agentDefaultsSchema = z.object({
  /** Directory is the default way to start an agent unless changed by the user. */
  locationMode: agentLocationModeSchema,
  /** Pre-filled directory when starting an agent in directory mode (e.g. ~/CodingProjects). */
  defaultDirectory: directoryPathSchema,
  /** Pre-filled worktree toggle when starting in a git checkout or project. */
  defaultWorktree: z.boolean(),
  /** Default mode of working: direct implementation (`work`) or concise ticket analysis (`plan`). */
  workMode: agentWorkModeSchema,
  /** Whether work-mode prompts tell the agent to commit locally only, ask before PR, or auto-open PR. */
  prPolicy: agentPrPolicySchema,
  /** Pre-selected coding tool when starting a new agent. */
  tool: agentToolSchema,
  /** Per-tool default model and permissions, configured in per-agent tabs. */
  choices: z.partialRecord(agentToolSchema, agentToolChoiceSchema),
});

export type AgentDefaults = z.infer<typeof agentDefaultsSchema>;

export const defaultAgentDefaults: AgentDefaults = {
  locationMode: 'directory',
  defaultDirectory: '~',
  defaultWorktree: true,
  workMode: 'work',
  prPolicy: 'commit_only',
  tool: 'claude',
  choices: {},
};

export const readAgentDefaultsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agent-settings',
  response: agentDefaultsSchema,
} as const satisfies RouteContract;

export const saveAgentDefaultsRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/agent-settings',
  body: agentDefaultsSchema,
  response: agentDefaultsSchema,
} as const satisfies RouteContract;
