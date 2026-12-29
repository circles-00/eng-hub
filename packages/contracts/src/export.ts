import { z } from 'zod';
import { agentDefaultsSchema } from './agent-settings';
import { agentPrPolicySchema } from './agents';
import { calendarProviderSchema, calendarRefreshMinutesSchema } from './calendars';
import { connectionServices } from './connections';
import { dayNoteKindSchema } from './day';
import { forgeNameSchema } from './forges';
import { libraryKinds } from './library';
import { reviewSettingsSchema } from './review-tools';
import type { RouteContract } from './route';
import { workspaceColours, workspaceNameSchema } from './workspaces';

const colourSchema = z.enum(workspaceColours);

const exportedConnectionSchema = z.object({
  id: z.string(),
  service: z.enum(connectionServices),
  label: z.string(),
  address: z.string().nullable(),
  email: z.string().nullable(),
});

const exportedProjectSchema = z.object({
  id: z.string(),
  connectionId: z.string(),
  service: forgeNameSchema,
  repository: z.string(),
  url: z.string(),
  baseBranch: z.string(),
  jiraKeys: z.array(z.string()),
  checkouts: z.record(z.string(), z.string()),
});

const exportedMachineSchema = z.object({
  id: z.string(),
  device: z.string(),
  system: z.string(),
  /** Public SSH host key and fingerprint only; never a private key. */
  login: z
    .object({
      user: z.string(),
      hostKey: z.string(),
      fingerprint: z.string(),
    })
    .nullable(),
  ownClaude: z.boolean(),
});

const exportedItemFileSchema = z.object({
  path: z.string(),
  content: z.string(),
  encoding: z.enum(['utf8', 'base64']),
});

const exportedLibraryItemSchema = z.object({
  id: z.string(),
  kind: z.enum(libraryKinds),
  name: z.string(),
  files: z.array(exportedItemFileSchema),
  changedAt: z.iso.datetime(),
});

/** How a project differs from its workspace in one item. */
const exportedProjectItemSchema = exportedLibraryItemSchema.extend({
  projectId: z.string(),
  isOff: z.boolean(),
  replaces: z.boolean(),
});

const exportedTimeEntrySchema = z.union([
  z.object({
    id: z.string(),
    ticketKey: z.string(),
    ticketSummary: z.string().nullable(),
    comment: z.string(),
    site: z.object({ connectionId: z.string(), address: z.string() }).nullable(),
    startedAt: z.iso.datetime(),
    endedAt: z.iso.datetime().nullable(),
  }),
  z.object({
    id: z.string(),
    ticketKey: z.string(),
    ticketSummary: z.string().nullable(),
    comment: z.string(),
    site: z.object({ connectionId: z.string(), address: z.string() }).nullable(),
    day: z.iso.date(),
    seconds: z.number().int().min(1),
  }),
]);

const exportedDayNoteSchema = z.object({
  id: z.string(),
  kind: dayNoteKindSchema,
  text: z.string(),
  ticketKey: z.string().nullable(),
  person: z.string().nullable(),
  followUpDate: z.string().nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

const exportedCalendarSchema = z.object({
  id: z.string(),
  provider: calendarProviderSchema,
  label: z.string(),
  host: z.string(),
  enabled: z.boolean(),
  refreshMinutes: calendarRefreshMinutesSchema,
});

/**
 * Portable snapshot of one workspace, without any tokens, passwords, or private keys (WS-6).
 */
export const workspaceExportSchema = z.object({
  version: z.literal(1),
  exportedAt: z.iso.datetime(),
  workspace: z.object({
    name: workspaceNameSchema,
    colour: colourSchema,
  }),
  connections: z.array(exportedConnectionSchema),
  projects: z.array(exportedProjectSchema),
  machines: z.array(exportedMachineSchema),
  library: z.array(exportedLibraryItemSchema),
  sharedItemsOn: z.array(z.string()),
  /** Exports from before projects could differ don't have it. */
  projectLibrary: z.array(exportedProjectItemSchema).default([]),
  reviewSettings: reviewSettingsSchema.nullable(),
  agentSettings: agentDefaultsSchema
    .extend({ prPolicy: agentPrPolicySchema.catch('commit_only') })
    .nullable()
    .optional(),
  calendars: z.array(exportedCalendarSchema).optional(),
  timeEntries: z.array(exportedTimeEntrySchema),
  dayNotes: z.array(exportedDayNoteSchema),
});

export type WorkspaceExport = z.infer<typeof workspaceExportSchema>;

const importedWorkspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  colour: colourSchema,
  archived: z.boolean(),
  damaged: z.boolean(),
});

/** Exports one workspace as JSON without any credentials or secrets. */
export const exportWorkspaceRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/export',
  response: workspaceExportSchema,
} as const satisfies RouteContract;

/** Creates a new workspace from an exported JSON bundle. */
export const importWorkspaceRoute = {
  method: 'POST',
  path: '/api/workspaces/import',
  body: z.object({
    bundle: workspaceExportSchema,
    name: workspaceNameSchema.optional(),
    colour: colourSchema.optional(),
  }),
  response: importedWorkspaceSchema,
} as const satisfies RouteContract;
