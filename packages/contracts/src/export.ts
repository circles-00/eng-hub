import { z } from 'zod';
import { agentDefaultsSchema } from './agent-settings';
import { agentPrPolicySchema } from './agents';
import {
  calendarLabelSchema,
  calendarProviderSchema,
  calendarRefreshMinutesSchema,
} from './calendars';
import {
  connectionAddressSchema,
  connectionEmailSchema,
  connectionLabelSchema,
  connectionServices,
} from './connections';
import { dayNoteKindSchema, isoDateSchema } from './day';
import { forgeNameSchema } from './forges';
import { itemNameSchema, itemPathSchema, libraryKinds } from './library';
import { fingerprintSchema, machineFolderSchema, machineUserSchema } from './machines';
import { branchSchema, jiraKeysSchema, repositorySchema } from './projects';
import { reviewSettingsSchema } from './review-tools';
import type { RouteContract } from './route';
import { ticketKeySchema } from './tickets';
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

const exportedTrackedSchema = z.object({
  id: z.string(),
  ticketKey: z.string(),
  ticketSummary: z.string().nullable(),
  comment: z.string(),
  site: z.object({ connectionId: z.string(), address: z.string() }).nullable(),
});
const exportedClockSchema = exportedTrackedSchema.extend({
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
});
const exportedDaySchema = exportedTrackedSchema.extend({
  day: z.iso.date(),
  seconds: z.number().int().min(1),
});
const exportedTimeEntrySchema = z.union([exportedClockSchema, exportedDaySchema]);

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

/** As every hub makes them. They become parts of addresses, folders and keys. */
const importedIdSchema = z.string().regex(/^[a-z0-9]{12}$/, 'Not an ID.');

const tracked = {
  id: importedIdSchema,
  ticketKey: ticketKeySchema,
  site: z.object({ connectionId: importedIdSchema, address: connectionAddressSchema }).nullable(),
};

const importedItem = {
  id: importedIdSchema,
  name: itemNameSchema,
  files: z.array(exportedItemFileSchema.extend({ path: itemPathSchema })),
};

/**
 * What comes in is a file that anybody may have written, so it is held to the rules of the forms.
 * What goes out isn't, because those rules may be newer than what is saved.
 */
export const workspaceImportSchema = workspaceExportSchema
  .extend({
    connections: z
      .array(
        exportedConnectionSchema.extend({
          id: importedIdSchema,
          label: connectionLabelSchema,
          address: connectionAddressSchema.nullable(),
          email: connectionEmailSchema.nullable(),
        }),
      )
      .refine(
        (connections) => new Set(connections.map(({ id }) => id)).size === connections.length,
        'Two connections have the same ID.',
      ),
    projects: z.array(
      exportedProjectSchema.extend({
        id: importedIdSchema,
        connectionId: importedIdSchema,
        repository: repositorySchema,
        url: z.url({ protocol: /^https$/ }),
        baseBranch: branchSchema,
        jiraKeys: jiraKeysSchema,
        checkouts: z.record(importedIdSchema, machineFolderSchema),
      }),
    ),
    machines: z.array(
      exportedMachineSchema.extend({
        id: importedIdSchema,
        device: z.string().regex(/^[a-z0-9][\w.:-]{0,252}$/i, 'Not the name of a machine.'),
        system: z.string().regex(/^[\w .()-]{0,100}$/, 'Not the name of a system.'),
        login: z
          .object({
            user: machineUserSchema,
            hostKey: z.string().regex(/^[\w@.-]+ [\w+/=-]+$/, 'Not a host key.'),
            fingerprint: fingerprintSchema,
          })
          .nullable(),
      }),
    ),
    library: z.array(exportedLibraryItemSchema.extend(importedItem)),
    sharedItemsOn: z.array(importedIdSchema),
    projectLibrary: z
      .array(exportedProjectItemSchema.extend({ ...importedItem, projectId: importedIdSchema }))
      .default([]),
    calendars: z
      .array(
        exportedCalendarSchema.extend({
          id: importedIdSchema,
          label: calendarLabelSchema,
          host: z.string().regex(/^[a-z0-9.-]{1,253}$/i, 'Not the name of a server.'),
        }),
      )
      .optional(),
    timeEntries: z.array(
      z.union([exportedClockSchema.extend(tracked), exportedDaySchema.extend(tracked)]),
    ),
    dayNotes: z.array(
      exportedDayNoteSchema.extend({
        id: importedIdSchema,
        ticketKey: ticketKeySchema.nullable(),
        followUpDate: isoDateSchema.nullable(),
      }),
    ),
  })
  .refine(
    ({ projects, connections }) =>
      projects.every(({ connectionId, service }) =>
        connections.some((each) => each.id === connectionId && each.service === service),
      ),
    'A project has no connection.',
  );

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
    bundle: workspaceImportSchema,
    name: workspaceNameSchema.optional(),
    colour: colourSchema.optional(),
  }),
  response: importedWorkspaceSchema,
} as const satisfies RouteContract;
