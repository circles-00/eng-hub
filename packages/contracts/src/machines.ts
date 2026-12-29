import { z } from 'zod';
import { doneSchema } from './done';
import { machineToolsSchema } from './review-tools';
import type { RouteContract } from './route';

/** Ends up in a command, so it can't start with a dash or hold anything a shell would read. */
export const deviceNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter its name or address.')
  .max(253)
  .regex(
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i,
    'Enter a name such as laptop.local, or an address such as 192.168.1.20.',
  );

export const machineUserSchema = z
  .string()
  .trim()
  .min(1, 'Enter the user name.')
  .max(64, 'This is too long to be a user name.')
  .regex(
    /^[A-Za-z_][\w.-]*$/,
    'A user name has only letters, digits, dots, dashes and underscores.',
  );

export const fingerprintSchema = z
  .string()
  .regex(/^SHA256:[A-Za-z0-9+/]{43}$/, 'Not a fingerprint.');

/** A path on a machine. `~` and anything without a slash in front start at the home folder. */
export const machineFolderSchema = z
  .string()
  .trim()
  .min(1, 'Enter a folder.')
  .max(1000, 'This is too long to be a folder.')
  // biome-ignore lint/suspicious/noControlCharactersInRegex: those are what it refuses.
  .regex(/^[^\u0000-\u001f\u007f]*$/, 'Not a folder.')
  .refine((path) => !path.startsWith('~') || /^~(\/|$)/.test(path), 'Write it as ~/folder.');

const deviceSchema = z.object({
  name: z.string(),
  /** Such as `linux` or `macOS`. Empty when it is not known. */
  system: z.string(),
  online: z.boolean(),
  /** Where it can be reached. Empty for the hub's own computer without Tailscale. */
  networks: z.array(z.enum(['tailscale', 'local'])),
  /** On the local network, as people often know a device by it. */
  address: z.string().nullable(),
  /** What this workspace calls it. Null while it doesn't have it. */
  added: z.string().nullable(),
  /** The computer the hub runs on, where commands need no SSH. */
  isHub: z.boolean(),
  /** False for phones and the like. */
  canRunAgents: z.boolean(),
});

export type Device = z.infer<typeof deviceSchema>;

const partSchema = z.object({
  /** `runner` keeps agents alive while nobody watches. */
  part: z.enum(['ssh', 'git', 'runner', 'claude']),
  state: z.enum(['ready', 'missing', 'outdated', 'signed_out', 'failed', 'not_checked']),
  version: z.string().nullable(),
  /** Where the program is on the machine. */
  path: z.string().nullable(),
  /** What is wrong and how to fix it. Null when nothing is. */
  problem: z.string().nullable(),
  /** Something to run on the machine that fixes it. */
  command: z.string().nullable(),
});

const machineCheckSchema = z.object({ at: z.iso.datetime(), parts: z.array(partSchema) });

export type MachineCheck = z.infer<typeof machineCheckSchema>;
export type MachinePart = z.infer<typeof partSchema>;

export const machineSchema = z.object({
  id: z.string(),
  device: z.string(),
  system: z.string(),
  /** Null for the hub's own computer, which needs no login. */
  login: z.object({ user: z.string(), fingerprint: z.string() }).nullable(),
  /** Null until it has been asked. */
  online: z.boolean().nullable(),
  /** Everything this workspace keeps there. */
  folder: z.string(),
  /** Where Claude keeps its sign-in and settings for this workspace. */
  claudeFolder: z.string(),
  check: machineCheckSchema.nullable(),
  /** The coding tools that were last found there. Null until someone looked. */
  tools: machineToolsSchema.nullable(),
  /** When its copy of the rules and skills was made, and whether that is still what they are. */
  library: z.object({ at: z.iso.datetime(), current: z.boolean() }).nullable(),
});

export type Machine = z.infer<typeof machineSchema>;

const deviceListSchema = z.object({
  devices: z.array(deviceSchema),
  tailscale: z.enum(['ready', 'not_installed', 'not_running', 'signed_out']),
  /** `none` when the hub's computer is on no private network. */
  localNetwork: z.enum(['searched', 'not_searched', 'none', 'off']),
  /** Who the hub runs as, which is often the user name on the other machines too. */
  suggestedUser: z.string(),
});

export type DeviceList = z.infer<typeof deviceListSchema>;

export const listDevicesRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/devices',
  /** Looking through the local network takes some seconds, and happens only when asked for. */
  query: z.object({ search: z.enum(['yes', 'no']) }),
  response: deviceListSchema,
  slow: true,
} as const satisfies RouteContract;

const identitySchema = z.object({ fingerprint: z.string() });

export const readIdentityRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/device-identity',
  query: z.object({ device: deviceNameSchema }),
  response: identitySchema,
  slow: true,
} as const satisfies RouteContract;

/** The script that lets the hub in, for the user to run on a new machine. */
export const machineSetupRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/machine-setup',
  response: z.object({ script: z.string() }),
} as const satisfies RouteContract;

export const listMachinesRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/machines',
  response: z.object({ machines: z.array(machineSchema) }),
} as const satisfies RouteContract;

export const addMachineRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/machines',
  body: z.object({
    device: deviceNameSchema,
    /** The fingerprint is the one the user confirmed. Null for the hub's own computer. */
    login: z.object({ user: machineUserSchema, fingerprint: fingerprintSchema }).nullable(),
  }),
  response: machineSchema,
  slow: true,
} as const satisfies RouteContract;

/** Pins the key that the machine shows now, after the user confirmed its fingerprint. */
export const trustMachineRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/machines/:machineId/identity',
  body: z.object({ fingerprint: fingerprintSchema }),
  response: machineSchema,
  slow: true,
} as const satisfies RouteContract;

export const checkMachineRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/machines/:machineId/check',
  response: machineSchema,
  slow: true,
} as const satisfies RouteContract;

export const removeMachineRoute = {
  method: 'DELETE',
  path: '/api/w/:workspaceId/machines/:machineId',
  response: doneSchema,
} as const satisfies RouteContract;
