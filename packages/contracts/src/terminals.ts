import { z } from 'zod';
import type { RouteContract } from './route';

/** Names on the page are cut to this, whoever wrote them. */
export const longestTerminalName = 60;
/** More than anybody arranges, and few enough to list. */
export const mostTerminals = 60;

const idSchema = z.string().min(1).max(64);

const tabSchema = z.object({
  id: idSchema,
  /** Null until the user gave it one. */
  name: z.string().max(longestTerminalName).nullable(),
  /** Terminals side by side, and in each column one below the other. By ID. */
  columns: z.array(z.array(idSchema).min(1)).min(1),
  /** The one that has the whole tab for now. */
  zoomed: idSchema.nullable(),
});

const spaceSchema = z.object({
  id: idSchema,
  name: z.string().max(longestTerminalName).nullable(),
  tabs: z.array(tabSchema).min(1),
});

/** How the terminals of a workspace are arranged on one machine, which keeps this itself. */
export const arrangementSchema = z.object({ spaces: z.array(spaceSchema) });

export type Arrangement = z.infer<typeof arrangementSchema>;
export type TerminalSpace = Arrangement['spaces'][number];
export type TerminalTab = TerminalSpace['tabs'][number];

const terminalSchema = z.object({
  /** Of the agent, or of the shell. */
  id: idSchema,
  kind: z.enum(['agent', 'shell']),
  /** What an agent works on, or the folder that a shell is in. Untrusted. */
  title: z.string(),
  /** The program that a shell runs now. Null while it waits, and for agents. Untrusted. */
  running: z.string().nullable(),
});

export type MachineTerminal = z.infer<typeof terminalSchema>;

const machineTerminalsSchema = arrangementSchema.extend({ terminals: z.array(terminalSchema) });

export type MachineTerminals = z.infer<typeof machineTerminalsSchema>;

const nextToSchema = z.object({ side: z.enum(['right', 'below']), of: idSchema });

/** Everything goes by ID, so what somebody else changed meanwhile can't make it hit another one. */
export const terminalChangeSchema = z.discriminatedUnion('do', [
  /** Opens a shell. The page names it, so asking twice opens one. */
  z.object({
    do: z.literal('open'),
    id: z.uuid(),
    /** It starts in the folder of this one. Null for the home folder, which needs a new space. */
    from: idSchema.nullable(),
    place: z.enum(['right', 'below', 'tab', 'space']),
  }),
  z.object({
    do: z.literal('rename'),
    what: z.enum(['tab', 'space']),
    id: idSchema,
    /** Empty takes the name away again. */
    name: z.string().trim().max(longestTerminalName, 'This name is too long.'),
  }),
  z.object({ do: z.literal('zoom'), id: idSchema, on: z.boolean() }),
  /** To a side of another terminal, to a tab of its own in a space, or to a space of its own. */
  z.object({
    do: z.literal('move'),
    id: idSchema,
    to: z.union([nextToSchema, z.object({ space: idSchema.nullable() })]),
  }),
  /** Before another tab, to the end of a space, or to a space of its own. */
  z.object({
    do: z.literal('move_tab'),
    id: idSchema,
    to: z.union([z.object({ before: idSchema }), z.object({ space: idSchema.nullable() })]),
  }),
]);

export type TerminalChange = z.infer<typeof terminalChangeSchema>;

export const readTerminalsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/machines/:machineId/terminals',
  response: machineTerminalsSchema,
  slow: true,
} as const satisfies RouteContract;

export const changeTerminalsRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/machines/:machineId/terminals',
  body: terminalChangeSchema,
  response: machineTerminalsSchema,
  slow: true,
} as const satisfies RouteContract;

const runningSchema = z.object({
  /** The shell. */
  id: idSchema,
  /** Programs that end with it. Untrusted. */
  programs: z.array(z.string()).min(1),
});

export type RunningInTerminal = z.infer<typeof runningSchema>;

export const closeTerminalsRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/machines/:machineId/terminals/close',
  body: z.object({
    what: z.enum(['terminal', 'tab', 'space']),
    id: idSchema,
    /** What the user read that ends with it. Anything else that runs by now is asked about first. */
    accepted: z.array(runningSchema).max(mostTerminals),
  }),
  response: z.discriminatedUnion('closed', [
    z.object({ closed: z.literal(true), now: machineTerminalsSchema }),
    /** Nothing was closed. */
    z.object({ closed: z.literal(false), running: z.array(runningSchema) }),
  ]),
  slow: true,
} as const satisfies RouteContract;

/** A shell, over a WebSocket of its own that speaks as the one of an agent does. */
export const shellPath = '/api/w/:workspaceId/machines/:machineId/shells/:shellId/terminal';
