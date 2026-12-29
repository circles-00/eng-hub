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

/** One of a tool's own commands, or of the user's or the project's. */
const agentCommandSchema = z.object({
  /** With what stands in front of it, such as `/compact` or `$release`. */
  command: z.string(),
  does: z.string(),
  from: z.enum(['tool', 'user', 'project']),
});

export type AgentCommand = z.infer<typeof agentCommandSchema>;

interface ToolOffer {
  name: string;
  /** What it may do. Not every tool has all of them. */
  permissions: readonly AgentPermissions[];
  /** Those in which its sandbox keeps it from committing. */
  cannotCommit: readonly AgentPermissions[];
  /** Its own commands, in the order they are offered. */
  commands: Readonly<Record<string, string>>;
  /** More of its own, which can be typed. Those that take the session elsewhere are not here. */
  otherCommands: readonly string[];
  /** Those that the page has a form of its own for. */
  settingsCommands: readonly string[];
  /** What sending now does to the work under way. */
  sendsNow: 'steers' | 'stops';
  /** Another model becomes the user's default there too. */
  keepsModel: boolean;
  /** The hub's own tools. Only one that can be kept from every other MCP server gets them. */
  getsHubTools: boolean;
}

const words = (text: string) => text.trim().split(/\s+/);

/** How the tools differ. Pages show this, and know nothing else about a single tool. */
export const agentTools: Readonly<Record<AgentTool, ToolOffer>> = {
  claude: {
    name: reviewToolNames.claude,
    permissions: ['plan', 'manual', 'acceptEdits', 'auto'],
    cannotCommit: [],
    // Checked with 2.1.358.
    commands: {
      '/compact': 'Shorten the conversation',
      '/clear': 'Begin a new conversation',
      '/context': 'Show what fills its memory',
      '/usage': 'Show what this session used and what is left of the plan',
      '/status': 'Show its version, account and settings',
      '/model': 'Use another model',
      '/effort': 'Set how hard it thinks',
      '/resume': 'Go on with an earlier conversation',
      '/rewind': 'Go back to an earlier point',
      '/code-review': 'Review the changes',
      '/security-review': 'Look for security problems in the changes',
      '/init': 'Write project instructions',
      '/memory': 'Open its instructions and memories',
      '/permissions': 'Show what it may do without asking',
      '/mcp': 'Show its connections to other services',
      '/tasks': 'Show what runs in the background',
      '/config': 'Change its settings, for all sessions',
      '/export': 'Save the conversation to a file',
      '/btw': 'Ask something on the side',
      '/rename': 'Name this session',
      '/help': 'Show its help',
    },
    otherCommands: words(`
      /add-dir /advisor /artifacts /autofix-pr /auto-mode-setup /batch /branch /bug /cd /changelog
      /chrome /claude-api /claude-approvals /claude-in-chrome /color /copy /dataviz /debug /deep-research
      /design /design-sync /diff /docs /doctor /eval-builder /fast /feedback /fewer-permission-prompts
      /focus /fork /goal /hooks /ide /import /insights /keybindings /letter /list-agents /loop /mobile
      /notifications /output-style /plan /plugin /plugin-authoring /powerup /rate-limit-options /recap
      /reload-plugins /reload-skills /remote-env /run /run-skill-generator /sandbox /schedule /ship
      /simplify /skills /slides /statusline /steward /team-onboarding /terminal-setup /theme
      /ultrareview /update-config /usage-credits /verify /whiteboard /workflow-authoring /workflows
    `),
    settingsCommands: ['/model'],
    sendsNow: 'stops',
    keepsModel: false,
    getsHubTools: true,
  },
  codex: {
    name: reviewToolNames.codex,
    permissions: ['manual', 'acceptEdits', 'auto'],
    cannotCommit: ['auto'],
    // Checked with 0.180.0.
    commands: {
      '/compact': 'Shorten the conversation',
      '/clear': 'Begin a new conversation',
      '/status': 'Show its settings and usage',
      '/model': 'Use another model',
      '/permissions': 'Change what it may do',
      '/review': 'Review the changes',
      '/resume': 'Go on with an earlier conversation',
      '/fork': 'Go on in a copy of this conversation',
      '/init': 'Write project instructions',
      '/plan': 'Plan first, without changing anything',
      '/goal': 'Work on until a goal is reached',
      '/recap': 'Sum up the conversation',
      '/skills': 'Show its skills',
      '/mcp': 'Show its connections to other services',
      '/memories': 'Set what it remembers',
      '/hooks': 'Show its hooks',
      '/fast': 'Answer faster, for more usage',
      '/rename': 'Name this conversation',
      '/pwd': 'Show its folder',
      '/warnings': 'Show its warnings',
    },
    otherCommands: words(`
      /new /usage /ps /presets /daybreak /keymap /vim /experimental /approve /import /worktree /config
      /agents /side /copy /export /raw /tui /diff /mention /cd /title /statusline /theme /pets /plugins
    `),
    settingsCommands: ['/model', '/permissions'],
    sendsNow: 'steers',
    keepsModel: false,
    getsHubTools: true,
  },
  agy: {
    name: reviewToolNames.agy,
    permissions: ['plan', 'manual', 'acceptEdits', 'auto'],
    cannotCommit: [],
    // Checked with 1.6.4.
    commands: {
      '/compact': 'Shorten the conversation',
      '/clear': 'Begin a new conversation',
      '/context': 'Show what fills its memory',
      '/usage': 'Show what is left of the plan',
      '/model': 'Use another model',
      '/effort': 'Set how hard it thinks',
      '/resume': 'Go on with an earlier conversation',
      '/rewind': 'Go back to an earlier point',
      '/fork': 'Go on in a copy of this conversation',
      '/skills': 'Show its skills',
      '/agents': 'Show its helpers',
      '/tasks': 'Show what runs in the background',
      '/diff': 'Show the changes',
      '/permissions': 'Show what it may do without asking',
      '/mcp': 'Show its connections to other services',
      '/config': 'Change its settings, for all sessions',
      '/btw': 'Ask something on the side',
      '/rename': 'Name this conversation',
      '/changelog': 'Show what is new in it',
      '/help': 'Show its help',
    },
    otherCommands: words(`
      /new /settings /branch /switch /undo /quota /add-dir /artifact /copy /credits /feedback /hooks
      /keybindings /plugin /projects /statusline /theme /thinking /title /goal /schedule /browser /plan
      /grill-me /teamwork /learn /boost /agy-customizations /antigravity-guide /run-workflow /swarm
    `),
    settingsCommands: ['/model'],
    sendsNow: 'steers',
    keepsModel: true,
    getsHubTools: false,
  },
};

const ends = 'This would end the session. Use “Stop agent” in the menu at the top.';
const changesAccount =
  'This changes the account of the tool on that machine, for every session. Do it there.';
const takesAway =
  'This would take the conversation away while the agent runs. Do it in the terminal.';

const leftOut: Readonly<Record<AgentTool, Readonly<Record<string, string>>>> = {
  claude: { '/exit': ends, '/quit': ends, '/login': changesAccount, '/logout': changesAccount },
  codex: {
    ...{ '/exit': ends, '/quit': ends, '/logout': changesAccount },
    ...{ '/delete': takesAway, '/archive': takesAway },
  },
  agy: { '/exit': ends, '/quit': ends, '/detach': ends, '/logout': changesAccount },
};

/**
 * Text without anything a terminal would take for a key: no Escape, no Ctrl-C, no end of a paste.
 * Only line breaks and tabs are kept of the control characters.
 */
export const withoutKeys = (text: string) =>
  text.replaceAll(/\r\n?/g, '\n').replaceAll(/(?![\n\t])\p{Cc}/gu, '');

/** What is typed for a prompt. Everything that looks at one looks at this. */
export const typedText = (prompt: string) => withoutKeys(prompt).replace(/^[\p{Cc}\p{Cf}\s]+/u, '');

/** The command that a prompt begins with. The path of a file is none. */
const commandIn = (prompt: string) => /^\/[^\s/]*(?=\s|$)/.exec(typedText(prompt))?.[0];

/** Why a command is not sent from a page. Undefined for all others. */
export const whyLeftOut = (tool: AgentTool, prompt: string): string | undefined =>
  leftOut[tool][commandIn(prompt)?.toLowerCase() ?? ''];

/**
 * A command that is not among the tool's own. The tools complete what they don't know to the
 * nearest one on their list, and that may end the session.
 */
export function unknownCommand(tool: AgentTool, prompt: string): string | undefined {
  const command = commandIn(prompt);
  const { commands, otherCommands } = agentTools[tool];
  const isKnown = !command || Object.hasOwn(commands, command) || otherCommands.includes(command);
  return isKnown ? undefined : command;
}

/** What an agent was started for. */
/** Threads on a change. */
export const threadIdsSchema = z.array(z.string()).min(1).max(100);

export const agentSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project'), projectId: z.string() }),
  z.object({ kind: z.literal('directory'), directory: z.string() }),
  z.object({ kind: z.literal('fix'), target: z.string() }),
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
  z.object({
    kind: z.literal('comments'),
    changeId: z.string(),
    threadIds: threadIdsSchema,
  }),
]);

export type AgentSource = z.infer<typeof agentSourceSchema>;

const waitingPromptSchema = z.object({
  id: z.string(),
  text: z.string(),
  /**
   * - `waiting`: the hub sends it once the agent waits.
   * - `sending`: it is on its way.
   * - `held`: `problem` says why. Only the user sends it from here on.
   */
  state: z.enum(['waiting', 'sending', 'held']),
  problem: z.string().nullable(),
});

export type WaitingPrompt = z.infer<typeof waitingPromptSchema>;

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
  /** The comments it was started for or got later. */
  comments: z.object({ changeId: z.string(), threadIds: z.array(z.string()) }).nullable(),
  permissions: agentPermissionsSchema.nullable(),
  /** Its full path. Null until it is known. */
  folder: z.string().nullable(),
  /** The branch of the worktree that was made for it. Null when it works in the user's checkout. */
  branch: z.string().nullable(),
  /** The tool's own ID of its conversation, to resume it in a terminal. Null until it is known. */
  conversation: z.string().nullable(),
  /** What the user sent while it was at work, in the order it goes there. */
  waiting: z.array(waitingPromptSchema),
  startedAt: z.iso.datetime(),
  /** When its state last changed. */
  changedAt: z.iso.datetime(),
});

export type Agent = z.infer<typeof agentSchema>;

/** A message that waited for a session when that ended without the hub. */
const unsentPromptSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  text: z.string(),
  /** Set when it may have arrived. */
  problem: z.string().nullable(),
});

export type UnsentPrompt = z.infer<typeof unsentPromptSchema>;

export const listAgentsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents',
  response: z.object({ agents: z.array(agentSchema), unsent: z.array(unsentPromptSchema) }),
} as const satisfies RouteContract;

/** For the tool's command line, which one argument of 128 KB has to fit on. */
export const longestPrompt = 30_000;

const promptSchema = z
  .string()
  .trim()
  .min(1, 'Write what it should do.')
  .max(longestPrompt, 'This prompt is too long.');

export const agentWorkModeSchema = z.enum(['work', 'plan']);
export type AgentWorkMode = z.infer<typeof agentWorkModeSchema>;

export const agentPrPolicySchema = z.enum(['commit_only', 'pr_on_approve', 'auto_pr']);
export type AgentPrPolicy = z.infer<typeof agentPrPolicySchema>;

/** The hub adds the chosen one to the prompt, so it can't disagree with what was chosen. */
const agentGuidelinesSchema = z.object({
  plan: z.string(),
  work: z.record(agentPrPolicySchema, z.string()),
});

export type AgentGuidelines = z.infer<typeof agentGuidelinesSchema>;

const agentProposalSchema = z.object({
  prompt: z.string(),
  /** Null when what it is for has rules of its own. */
  guidelines: agentGuidelinesSchema.nullable(),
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
 * Answers at once, except for conflicts and comments, whose branch is looked at first. The agent then goes
 * through its steps of starting.
 */
export const startAgentRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents',
  body: z.object({
    source: agentSourceSchema,
    projectId: z.string().nullable(),
    directory: z
      .string()
      .trim()
      .min(1, 'Choose a directory.')
      .max(1_000, 'This directory path is too long.')
      .refine((value) => !value.includes('\0') && !value.includes('\n'), 'Invalid directory path.')
      .optional(),
    machineId: z.string(),
    worktree: z.boolean(),
    tool: agentToolSchema,
    model: modelSchema.nullable(),
    permissions: agentPermissionsSchema,
    prompt: promptSchema,
    /** Without it, nothing is added to the prompt, and the agent only commits. */
    workMode: agentWorkModeSchema.optional(),
    prPolicy: agentPrPolicySchema.optional(),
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
  body: z.object({
    text: promptSchema,
    /** `now` also reaches one that is at work. Otherwise it waits for the end of that. */
    when: z.enum(['now', 'in_turn']).default('in_turn'),
    /** Made by the page, so that asking twice sends it once. */
    promptId: z.uuid(),
  }),
  response: z.object({
    /** True when it waits, and shows with the agent. */
    isWaiting: z.boolean(),
    /** What a command only wrote on the screen. Null when the conversation has it, or it said nothing. */
    said: z.string().nullable(),
  }),
  slow: true,
} as const satisfies RouteContract;

/** Sends one that waits right away, or with null all of them in their order. */
export const sendWaitingRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/waiting/send',
  body: z.object({ promptId: z.string().nullable() }),
  response: doneSchema,
  slow: true,
} as const satisfies RouteContract;

/** Takes one back that waits. Nothing of it was sent. */
export const removeWaitingRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/waiting/remove',
  body: z.object({ promptId: z.string() }),
  response: doneSchema,
} as const satisfies RouteContract;

/** Those of the tool, and those of the user and the project on its machine. */
export const listCommandsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents/:agentId/commands',
  response: z.object({
    commands: z.array(agentCommandSchema),
    /** Why those of the user and the project are missing. Null when they are there. */
    problem: z.string().nullable(),
  }),
  slow: true,
} as const satisfies RouteContract;

const agentSettingsSchema = z.object({
  /** `anything`: it does everything without asking. Null when it can't be told. */
  permissions: z.union([agentPermissionsSchema, z.literal('anything')]).nullable(),
  /** As the tool calls it. Null when it can't be told. */
  model: z.string().nullable(),
});

export type AgentSettings = z.infer<typeof agentSettingsSchema>;

/** What a session that was started elsewhere runs with now, read from it. */
export const readAgentSettingsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents/:agentId/settings',
  response: agentSettingsSchema,
  slow: true,
} as const satisfies RouteContract;

/** Changes what it may do while it runs, and only for this session. */
export const changePermissionsRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/permissions',
  body: z.object({ permissions: agentPermissionsSchema }),
  response: agentSettingsSchema,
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

/**
 * A picture that was attached, by the name of its file. It answers with the picture itself, or with
 * an error like any other route.
 */
export const readPictureRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents/:agentId/pictures/:name',
  response: z.unknown(),
  slow: true,
} as const satisfies RouteContract;

const agentQuestionSchema = z.object({
  /** Identifies this question, so that an answer never reaches another one. */
  id: z.string(),
  /**
   * - `question`: the agent can't go on before it is answered.
   * - `screen`: a command shows or offers something.
   */
  kind: z.enum(['question', 'screen']),
  text: z.string(),
  options: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      detail: z.string().nullable(),
      /** What counts now. */
      isCurrent: z.boolean(),
    }),
  ),
  /** What else can be done with it, such as closing it. */
  actions: z.array(z.object({ key: z.string(), label: z.string() })),
  /** Choices that the hub does not offer, because the agent would then do anything unasked. */
  leftOut: z.array(z.string()),
});

export type AgentQuestion = z.infer<typeof agentQuestionSchema>;

/** Null when it asks and shows nothing, or something that only its terminal can show. */
export const readQuestionRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents/:agentId/question',
  response: z.object({ question: agentQuestionSchema.nullable() }),
  slow: true,
} as const satisfies RouteContract;

/** Takes only a key that the question came with. */
export const answerQuestionRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/answer',
  body: z.object({ questionId: z.string(), key: z.string().min(1).max(20) }),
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
  /** Null unless it solves conflicts. By what Git says, and not the agent. */
  conflicts: z
    .object({
      /** Why it can't be told which files had conflicts. Nothing is listed then. */
      problem: z.string().nullable(),
      /** Those that had conflicts, and whether some are left in it. */
      files: z.array(z.object({ path: z.string(), left: z.boolean() })),
      /** Those that are just as Git merged them. */
      clean: z.array(z.string()),
    })
    .nullable(),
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
  /** What a command wrote. */
  z.object({ ...itemBase, kind: z.literal('output'), text: z.string() }),
  /** Something about the conversation itself, such as that it was shortened. */
  z.object({ ...itemBase, kind: z.literal('note'), text: z.string() }),
]);

export type ConversationItem = z.infer<typeof conversationItemSchema>;

/** A background shell started by the agent, still running or already ended. */
export const backgroundShellSchema = z.object({
  id: z.string(),
  command: z.string(),
  description: z.string().nullable(),
  state: z.enum(['running', 'done', 'failed', 'stopped']),
  exitCode: z.int().nullable(),
  startedAt: z.iso.datetime().nullable(),
  endedAt: z.iso.datetime().nullable(),
  durationMs: z.number().nonnegative().nullable(),
  /** Recent output already known from the conversation. */
  output: z.string().nullable(),
  /** True when live output can be read on demand from the machine. */
  hasLiveOutput: z.boolean(),
  /** True when the hub can stop this shell while it runs. */
  canStop: z.boolean(),
});

export type BackgroundShell = z.infer<typeof backgroundShellSchema>;

/** A subagent started by the agent, still working or already finished. */
export const subagentSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  role: z.string().nullable(),
  prompt: z.string().nullable(),
  state: z.enum(['working', 'done', 'failed', 'stopped']),
  startedAt: z.iso.datetime().nullable(),
  endedAt: z.iso.datetime().nullable(),
  durationMs: z.number().nonnegative().nullable(),
  stepCount: z.int().nonnegative(),
  recentSteps: z.array(z.string()),
  result: z.string().nullable(),
  /** True when its own conversation can be opened. */
  hasConversation: z.boolean(),
});

export type SubagentSummary = z.infer<typeof subagentSummarySchema>;

/** Turn timing, token usage and context window fill where the tool reports them. */
export const sessionTelemetrySchema = z.object({
  /** When the current or last turn began. */
  turnStartedAt: z.iso.datetime().nullable(),
  /** How long the last finished turn took, in milliseconds. */
  lastTurnMs: z.number().nonnegative().nullable(),
  model: z.string().nullable(),
  tokens: z
    .object({
      input: z.int().nonnegative(),
      output: z.int().nonnegative(),
      cached: z.int().nonnegative().nullable(),
    })
    .nullable(),
  context: z
    .object({
      used: z.int().nonnegative(),
      limit: z.int().positive().nullable(),
    })
    .nullable(),
});

export type SessionTelemetry = z.infer<typeof sessionTelemetrySchema>;

/** Live details of an agent session, staying visible after the turn has ended. */
export const sessionDetailsSchema = z.object({
  shells: z.array(backgroundShellSchema),
  subagents: z.array(subagentSummarySchema),
  telemetry: sessionTelemetrySchema,
});

export type SessionDetails = z.infer<typeof sessionDetailsSchema>;

export const emptySessionTelemetry: SessionTelemetry = {
  turnStartedAt: null,
  lastTurnMs: null,
  model: null,
  tokens: null,
  context: null,
};

export const emptySessionDetails: SessionDetails = {
  shells: [],
  subagents: [],
  telemetry: emptySessionTelemetry,
};

/** Safe identifier for a background shell or subagent in URL paths. */
export const detailIdPattern = /^[A-Za-z0-9._-]{1,128}$/;

/** Reads live or recent output of one background shell. */
export const readShellOutputRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents/:agentId/shells/:shellId/output',
  response: z.object({
    output: z.string(),
    cut: z.boolean(),
  }),
  slow: true,
} as const satisfies RouteContract;

/** Stops a running background shell. */
export const stopShellRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/agents/:agentId/shells/:shellId/stop',
  response: doneSchema,
  slow: true,
} as const satisfies RouteContract;

/** Reads a subagent's own conversation and telemetry. */
export const readSubagentRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/agents/:agentId/subagents/:subagentId',
  response: z.object({
    items: z.array(conversationItemSchema),
    telemetry: sessionTelemetrySchema.nullable(),
  }),
  slow: true,
} as const satisfies RouteContract;

/**
 * The conversation of an agent, over a WebSocket of its own. A page that comes back names the first
 * item it has with `?from=`, and gets all from there on.
 */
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
  /** Live session details: background shells, subagents, turn time, tokens and context. */
  z.object({
    type: z.literal('details'),
    details: sessionDetailsSchema,
  }),
  /** Its machine does not answer when `isAway`. Otherwise there is none yet. */
  z.object({ type: z.literal('waiting'), isAway: z.boolean() }),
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
