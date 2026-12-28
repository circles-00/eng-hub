import { z } from 'zod';
import { changedFileSchema, readLinesRoute, readPatchesRoute } from './changes';
import { doneSchema } from './done';
import type { RouteContract } from './route';
import { ticketKeySchema } from './tickets';

/**
 * - `starting`: its folder is being prepared, or Claude has not shown anything yet.
 * - `needs_you`: it asked something and waits.
 * - `done`: it finished, and the user has not looked at it since.
 * - `idle`: it waits for the next prompt.
 * - `unclear`: it runs, and what it shows is not known to the hub.
 * - `stopped`: it no longer runs. It can continue where it was.
 * - `offline`: its machine doesn't answer.
 */
export const agentStateSchema = z.enum([
  'starting',
  'working',
  'needs_you',
  'done',
  'idle',
  'unclear',
  'stopped',
  'offline',
]);

export type AgentState = z.infer<typeof agentStateSchema>;

/**
 * What an agent may do without asking, from least to most, in the words of Claude Code. The mode
 * that never asks is not one of them.
 */
export const agentPermissionsSchema = z.enum(['plan', 'manual', 'acceptEdits', 'auto']);

export type AgentPermissions = z.infer<typeof agentPermissionsSchema>;

/** What an agent was started for. */
export const agentSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project'), projectId: z.string() }),
  z.object({
    kind: z.literal('ticket'),
    ticketKey: ticketKeySchema,
    connectionId: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('findings'),
    changeId: z.string(),
    remarkIds: z.array(z.string()).min(1).max(100),
  }),
]);

export type AgentSource = z.infer<typeof agentSourceSchema>;

const agentSchema = z.object({
  id: z.string(),
  /** The first line of its prompt. */
  title: z.string(),
  state: agentStateSchema,
  /** What it is doing, in its own words, or which step of starting it is at. */
  doing: z.string().nullable(),
  /** Why it could not start, or something to know about how it started. */
  problem: z.string().nullable(),
  /** Another number whenever it starts or stops working or asks something. */
  turn: z.number(),
  machineId: z.string(),
  device: z.string(),
  repository: z.string(),
  source: agentSourceSchema,
  permissions: agentPermissionsSchema,
  /** Its full path. Null until it is known. */
  folder: z.string().nullable(),
  /** The branch of the worktree that was made for it. Null when it works in the user's checkout. */
  branch: z.string().nullable(),
  startedAt: z.iso.datetime(),
  /** When its state last changed. */
  changedAt: z.iso.datetime(),
});

export type Agent = z.infer<typeof agentSchema>;

export const listAgentsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents',
  response: z.object({ agents: z.array(agentSchema) }),
} as const satisfies RouteContract;

/** For Claude's command line, which one argument of 128 KB has to fit on. */
export const longestPrompt = 30_000;

const promptSchema = z
  .string()
  .trim()
  .min(1, 'Write what it should do.')
  .max(longestPrompt, 'This prompt is too long.');

const agentProposalSchema = z.object({
  prompt: z.string(),
  /** Null when no project is known for it, so that the user has to choose. */
  projectId: z.string().nullable(),
  /** It can only be done in a worktree of its own. */
  needsWorktree: z.boolean(),
  /** Something that is missing from the prompt, and why. */
  note: z.string().nullable(),
});

export type AgentProposal = z.infer<typeof agentProposalSchema>;

/** What to start with. Nothing is started, and the user can change all of it. */
export const proposeAgentRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agent-proposal',
  body: z.object({ source: agentSourceSchema }),
  response: agentProposalSchema,
  slow: true,
} as const satisfies RouteContract;

/** Answers at once. The agent then goes through its steps of starting. */
export const startAgentRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents',
  body: z.object({
    source: agentSourceSchema,
    projectId: z.string(),
    machineId: z.string(),
    worktree: z.boolean(),
    permissions: agentPermissionsSchema,
    prompt: promptSchema,
  }),
  response: agentSchema,
} as const satisfies RouteContract;

export const readAgentRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents/:agentId',
  response: agentSchema,
} as const satisfies RouteContract;

/** Starts one that stopped again, where it was. */
export const continueAgentRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/continue',
  response: agentSchema,
} as const satisfies RouteContract;

/** Its conversation and files stay. */
export const stopAgentRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/stop',
  response: agentSchema,
  slow: true,
} as const satisfies RouteContract;

export const sendPromptRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/prompt',
  body: z.object({ text: promptSchema }),
  response: doneSchema,
  slow: true,
} as const satisfies RouteContract;

const agentQuestionSchema = z.object({
  /** Identifies this question, so that an answer never reaches another one. */
  id: z.string(),
  text: z.string(),
  options: z.array(z.object({ key: z.string(), label: z.string() })),
});

export type AgentQuestion = z.infer<typeof agentQuestionSchema>;

/** Null when it asks nothing, or something that only its terminal can show. */
export const readQuestionRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents/:agentId/question',
  response: z.object({ question: agentQuestionSchema.nullable() }),
  slow: true,
} as const satisfies RouteContract;

export const answerQuestionRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/answer',
  body: z.object({ questionId: z.string(), key: z.string().regex(/^[1-9]$/, 'Not an answer.') }),
  response: doneSchema,
  slow: true,
} as const satisfies RouteContract;

const commitLineSchema = z.object({ id: z.string(), title: z.string() });

const agentLossSchema = z.object({
  /** Identifies what was found, for the removal to compare with. */
  id: z.string(),
  /** Null when no worktree was made for it, or it is gone. */
  worktree: z
    .object({
      folder: z.string(),
      branch: z.string(),
      /** Files with changes that are in no commit. */
      uncommitted: z.array(z.string()),
      /** Files that git ignores, such as builds and local settings. */
      ignored: z.array(z.string()),
      /** Commits that are in no other branch, here or where it was cloned from. */
      commits: z.array(commitLineSchema),
      /** False when there are more commits than are listed. */
      complete: z.boolean(),
    })
    .nullable(),
  running: z.boolean(),
});

export type AgentLoss = z.infer<typeof agentLossSchema>;

/** What would be gone if the agent was removed now. */
export const readAgentLossRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents/:agentId/loss',
  response: agentLossSchema,
  slow: true,
} as const satisfies RouteContract;

/** Stops it, and removes the worktree and branch that were made for it. */
export const removeAgentRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/remove',
  body: z.object({
    /** What the user agreed to lose. Null to forget an agent whose machine is gone. */
    lossId: z.string().nullable(),
  }),
  response: doneSchema,
  slow: true,
} as const satisfies RouteContract;

const agentChangesSchema = z.object({
  /** Identifies the state of its files that everything here is about. */
  version: z.string(),
  files: z.array(changedFileSchema),
  complete: z.boolean(),
  commits: z.array(commitLineSchema),
  /** Whether some of the changes are in no commit. */
  uncommitted: z.boolean(),
  readAt: z.iso.datetime(),
});

export type AgentChanges = z.infer<typeof agentChangesSchema>;

/** All it changed since it started, committed or not. */
export const readAgentChangesRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents/:agentId/changes',
  response: agentChangesSchema,
  slow: true,
} as const satisfies RouteContract;

export const readAgentPatchesRoute = {
  ...readPatchesRoute,
  path: '/api/w/:workspaceId/agents/:agentId/patches',
  slow: true,
} as const satisfies RouteContract;

export const readAgentLinesRoute = {
  ...readLinesRoute,
  path: '/api/w/:workspaceId/agents/:agentId/lines',
  slow: true,
} as const satisfies RouteContract;

/** The terminal of an agent, over a WebSocket of its own. */
export const terminalPath = '/api/w/:workspaceId/agents/:agentId/terminal';

export const largestTerminal = { columns: 300, rows: 120 };

/** What a page sends. */
export const terminalInputSchema = z.discriminatedUnion('type', [
  /** How much fits on its screen. Whoever sent this last decides the size for everyone. */
  z.object({
    type: z.literal('size'),
    columns: z.int().min(20).max(largestTerminal.columns),
    rows: z.int().min(5).max(largestTerminal.rows),
  }),
  /** Key presses, as a terminal sends them. */
  z.object({ type: z.literal('keys'), text: z.string().min(1).max(4_096) }),
  /** Text that must not press keys, whatever is in it. */
  z.object({ type: z.literal('paste'), text: z.string().min(1).max(longestPrompt) }),
  /** Lines to go back, or forward when below zero. */
  z.object({ type: z.literal('scroll'), lines: z.int().min(-200).max(200) }),
]);

export type TerminalInput = z.infer<typeof terminalInputSchema>;

/** What a page gets. */
export const terminalOutputSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('screen'),
    /** The whole screen, instead of only what changed on it. The first one always is. */
    full: z.boolean(),
    columns: z.number(),
    rows: z.number(),
    text: z.string(),
  }),
  /** The connection to the machine is gone. A whole screen follows once it is back. */
  z.object({ type: z.literal('waiting') }),
  /** The agent no longer runs. */
  z.object({ type: z.literal('ended') }),
]);

export type TerminalOutput = z.infer<typeof terminalOutputSchema>;

const agentEventSchema = z.object({
  type: z.literal('agent'),
  agent: agentSchema,
  /** Set when this is news for a user who is elsewhere. */
  news: z.enum(['needs_you', 'finished']).nullable(),
});

const agentRemovedSchema = z.object({ type: z.literal('agent_removed'), agentId: z.string() });

export const agentEvents = [agentEventSchema, agentRemovedSchema] as const;
export type AgentEvent = z.infer<typeof agentEventSchema> | z.infer<typeof agentRemovedSchema>;
