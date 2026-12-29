import { z } from 'zod';
import { changedFileSchema, readLinesRoute, readPatchesRoute } from './changes';
import { doneSchema } from './done';
import { modelSchema, reviewToolNames, reviewToolSchema } from './review-tools';
import type { RouteContract } from './route';
import { ticketKeySchema } from './tickets';

/**
 * - `starting`: its folder is being prepared, or its tool has not shown anything yet.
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

/** The tools that an agent can be. They all look and work the same. */
export const agentToolSchema = reviewToolSchema.extract(['claude', 'codex', 'agy']);

export type AgentTool = z.infer<typeof agentToolSchema>;

/**
 * What an agent may do without asking, from least to most. The modes in which a tool does anything
 * at all without asking are not among them.
 */
export const agentPermissionsSchema = z.enum(['plan', 'manual', 'acceptEdits', 'auto']);

export type AgentPermissions = z.infer<typeof agentPermissionsSchema>;

interface ToolOffer {
  name: string;
  /** What it may do. Not every tool has all of them. */
  permissions: readonly AgentPermissions[];
  /** Those in which its sandbox keeps it from committing. */
  cannotCommit: readonly AgentPermissions[];
  /** Its own commands that are worth a button. Any other can be typed. */
  commands: readonly { command: string; does: string; needsTerminal: boolean }[];
}

/** How the tools differ. Pages show this, and know nothing else about a single tool. */
export const agentTools: Readonly<Record<AgentTool, ToolOffer>> = {
  claude: {
    name: reviewToolNames.claude,
    permissions: ['plan', 'manual', 'acceptEdits', 'auto'],
    cannotCommit: [],
    commands: [
      { command: '/compact', does: 'Shorten the conversation', needsTerminal: false },
      { command: '/clear', does: 'Begin a new conversation', needsTerminal: false },
      { command: '/init', does: 'Write project instructions', needsTerminal: false },
      { command: '/context', does: 'Show what fills its memory', needsTerminal: true },
      { command: '/usage', does: 'Show what is left of the plan', needsTerminal: true },
    ],
  },
  codex: {
    name: reviewToolNames.codex,
    permissions: ['manual', 'acceptEdits', 'auto'],
    cannotCommit: ['auto'],
    commands: [
      { command: '/compact', does: 'Shorten the conversation', needsTerminal: false },
      { command: '/clear', does: 'Begin a new conversation', needsTerminal: false },
      { command: '/init', does: 'Write project instructions', needsTerminal: false },
      { command: '/status', does: 'Show its settings and usage', needsTerminal: true },
      { command: '/review', does: 'Review the changes', needsTerminal: true },
    ],
  },
  agy: {
    name: reviewToolNames.agy,
    permissions: ['plan', 'manual', 'acceptEdits', 'auto'],
    cannotCommit: [],
    commands: [
      { command: '/clear', does: 'Begin a new conversation', needsTerminal: false },
      { command: '/rewind', does: 'Go back to an earlier point', needsTerminal: true },
      { command: '/skills', does: 'Show its skills', needsTerminal: true },
    ],
  },
};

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
  z.object({ kind: z.literal('conflicts'), changeId: z.string() }),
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
  tool: agentToolSchema,
  /** Null leaves it to the tool. */
  model: modelSchema.nullable(),
  /** It was started elsewhere. The hub shows it, and did not choose what it may do. */
  outside: z.boolean(),
  /** Null when it was started outside of all projects of the workspace. */
  repository: z.string().nullable(),
  /** Null when it was started elsewhere, as is `permissions`. */
  source: agentSourceSchema.nullable(),
  permissions: agentPermissionsSchema.nullable(),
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

/** For the tool's command line, which one argument of 128 KB has to fit on. */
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

/**
 * Answers at once, except for conflicts, whose branch is looked at first. The agent then goes
 * through its steps of starting.
 */
export const startAgentRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents',
  body: z.object({
    source: agentSourceSchema,
    projectId: z.string(),
    machineId: z.string(),
    worktree: z.boolean(),
    tool: agentToolSchema,
    model: modelSchema.nullable(),
    permissions: agentPermissionsSchema,
    prompt: promptSchema,
  }),
  response: agentSchema,
  slow: true,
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

/** Ends what it does now. It then waits for the next prompt. */
export const interruptAgentRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/interrupt',
  response: doneSchema,
  slow: true,
} as const satisfies RouteContract;

/** One that runs starts again with these, and goes on with its conversation. */
export const configureAgentRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/settings',
  body: z.object({ model: modelSchema.nullable(), permissions: agentPermissionsSchema }),
  response: agentSchema,
  slow: true,
} as const satisfies RouteContract;

export const largestAttachment = 5_000_000;

/** Puts a file where the agent can read it. A prompt then names it by its path. */
export const attachFileRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/files',
  body: z.object({
    name: z.string().trim().min(1).max(200),
    content: z.base64().max(Math.ceil(largestAttachment / 3) * 4, 'This file is larger than 5 MB.'),
  }),
  response: z.object({ path: z.string() }),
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
      /** The branch is that of a change, and stays. */
      keepsBranch: z.boolean(),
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

/** Stops it, and removes the worktree and the branch, if they were made for it. */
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

const itemBase = {
  /** The same for as long as the conversation has it. */
  id: z.string(),
};

/** One thing in a conversation, whichever tool it is with. Everything in it is untrusted. */
export const conversationItemSchema = z.discriminatedUnion('kind', [
  z.object({ ...itemBase, kind: z.literal('prompt'), text: z.string() }),
  z.object({ ...itemBase, kind: z.literal('answer'), text: z.string() }),
  /** A step of its work, such as a command. */
  z.object({
    ...itemBase,
    kind: z.literal('step'),
    title: z.string(),
    state: z.enum(['running', 'done', 'failed']),
    input: z.string().nullable(),
    output: z.string().nullable(),
    /** What it changed in files. The patch is null when only the path is known. */
    changes: z.array(
      z.object({
        path: z.string(),
        status: z.enum(['added', 'modified', 'removed']),
        patch: z.string().nullable(),
      }),
    ),
    /** Something of it is too long to show here. */
    cut: z.boolean(),
  }),
  z.object({
    ...itemBase,
    kind: z.literal('plan'),
    steps: z.array(z.object({ text: z.string(), state: z.enum(['open', 'now', 'done']) })),
  }),
  /** Something about the conversation itself, such as that it was shortened. */
  z.object({ ...itemBase, kind: z.literal('note'), text: z.string() }),
]);

export type ConversationItem = z.infer<typeof conversationItemSchema>;

/** The conversation of an agent, over a WebSocket of its own. */
export const conversationPath = '/api/w/:workspaceId/agents/:agentId/conversation';

/** A page asks for what came before the first item it has. */
export const conversationInputSchema = z.object({ type: z.literal('older') });

export const conversationOutputSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('items'),
    /** Where the first of these is in the whole conversation. */
    start: z.int().min(0),
    items: z.array(conversationItemSchema),
    /**
     * - `all`: forget what was there.
     * - `end`: everything from `start` on is this now.
     * - `older`: these come before what is there.
     */
    replaces: z.enum(['all', 'end', 'older']),
  }),
  /** There is none yet, or its machine does not answer. */
  z.object({ type: z.literal('waiting') }),
  /** It can't be read. The terminal still shows it. */
  z.object({ type: z.literal('unreadable'), message: z.string() }),
]);

export type ConversationOutput = z.infer<typeof conversationOutputSchema>;

const agentEventSchema = z.object({
  type: z.literal('agent'),
  agent: agentSchema,
  /** Set when this is news for a user who is elsewhere. */
  news: z.enum(['needs_you', 'finished']).nullable(),
});

const agentRemovedSchema = z.object({ type: z.literal('agent_removed'), agentId: z.string() });

export const agentEvents = [agentEventSchema, agentRemovedSchema] as const;
export type AgentEvent = z.infer<typeof agentEventSchema> | z.infer<typeof agentRemovedSchema>;
