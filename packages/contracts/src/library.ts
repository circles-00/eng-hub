import { z } from 'zod';
import { doneSchema } from './done';
import { machineFolderSchema, machineSchema } from './machines';
import type { RouteContract } from './route';

export const libraryKinds = ['rule', 'skill', 'agent'] as const;

const kindSchema = z.enum(libraryKinds);

export type LibraryKind = z.infer<typeof kindSchema>;

/** It becomes the name of a file or folder on machines. */
export const itemNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter a name.')
  .max(64, 'Use at most 64 characters.')
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    'Use small letters, digits and single dashes, as in code-style.',
  );

/** What the hub has rules of its own for. A rule with the same name takes their place. */
export const defaultRuleNames = ['review', 'conflicts'] as const;

export type DefaultRuleName = (typeof defaultRuleNames)[number];

/** Inside an item, so it can lead nowhere else. */
export const itemPathSchema = z
  .string()
  .trim()
  .min(1, 'Enter a file name.')
  .max(200, 'This is too long to be a file name.')
  .regex(/^[^\\\p{Cc}]*$/u, 'Not a file name.')
  .refine(
    (path) => path.split('/').every((part) => !['', '.', '..'].includes(part)),
    'Write it as file.md or folder/file.md.',
  );

export const itemTextSchema = z.string().max(200_000, 'Use at most 200,000 characters.');

const itemSchema = z.object({
  id: z.string(),
  kind: kindSchema,
  name: z.string(),
  /** Its own words about what it is for. May be empty. */
  description: z.string(),
  changedAt: z.iso.datetime(),
});

export type LibraryItem = z.infer<typeof itemSchema>;

const itemDetailSchema = itemSchema.extend({
  /** The main file first. */
  files: z.array(
    z.object({
      path: z.string(),
      /** Null when it isn't text, such as an image. */
      text: z.string().nullable(),
      size: z.number(),
    }),
  ),
});

export type LibraryItemDetail = z.infer<typeof itemDetailSchema>;

const sharedItemSchema = itemSchema.extend({
  /** Switched on for this workspace. */
  on: z.boolean(),
  /** The workspace has its own item of this kind and name, which is used instead. */
  replaced: z.boolean(),
});

export type SharedLibraryItem = z.infer<typeof sharedItemSchema>;

export const listLibraryRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/library',
  response: z.object({
    items: z.array(itemSchema),
    shared: z.array(sharedItemSchema),
    /** The hub's own rules that nothing here takes the place of. */
    defaults: z.array(z.object({ name: z.enum(defaultRuleNames), text: z.string() })),
  }),
} as const satisfies RouteContract;

/** The same for a workspace's own library and for the shared one. */
function itemRoutes<Place extends string>(place: Place) {
  return {
    create: {
      method: 'POST',
      path: `/api/${place}`,
      body: z.object({
        kind: kindSchema,
        name: itemNameSchema,
        description: z
          .string()
          .trim()
          .min(1, 'Say what it is for.')
          .max(500, 'Use at most 500 characters.'),
      }),
      response: itemDetailSchema,
    },
    read: { method: 'GET', path: `/api/${place}/:itemId`, response: itemDetailSchema },
    saveFile: {
      method: 'PUT',
      path: `/api/${place}/:itemId/file`,
      body: z.object({
        path: itemPathSchema,
        text: itemTextSchema,
        /** The item's `changedAt` that the text is based on, so that no other change is lost. */
        basedOn: z.iso.datetime(),
      }),
      response: itemDetailSchema,
    },
    removeFile: {
      method: 'DELETE',
      path: `/api/${place}/:itemId/file`,
      query: z.object({ path: itemPathSchema }),
      response: itemDetailSchema,
    },
    remove: {
      method: 'DELETE',
      path: `/api/${place}/:itemId`,
      /** The item's `changedAt` that the user saw. With it, no newer change is deleted. */
      query: z.object({ basedOn: z.iso.datetime().optional() }),
      response: doneSchema,
    },
  } as const satisfies Record<string, RouteContract>;
}

export const workspaceItemRoutes = itemRoutes('w/:workspaceId/library');
/** Those that a project has of its own. */
export const projectItemRoutes = itemRoutes('w/:workspaceId/projects/:projectId/library');
export const sharedItemRoutes = itemRoutes('shared-library');

export const switchSharedItemRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/shared-library',
  body: z.object({ itemId: z.string(), on: z.boolean() }),
  response: doneSchema,
} as const satisfies RouteContract;

export const findSkillsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/machines/:machineId/skills',
  query: z.object({ folder: machineFolderSchema }),
  /** Full paths of folders. */
  response: z.object({ skills: z.array(z.string()) }),
  slow: true,
} as const satisfies RouteContract;

export const importSkillRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/library-import',
  body: z.object({
    machineId: z.string(),
    folder: machineFolderSchema,
    to: z.enum(['workspace', 'shared']),
  }),
  response: z.object({
    item: itemDetailSchema,
    /** How many links and special files were not copied. */
    leftOut: z.number(),
  }),
  slow: true,
} as const satisfies RouteContract;

/** Makes the machine's copy of the rules and skills what they are now. */
export const syncLibraryRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/machines/:machineId/library',
  response: machineSchema,
  slow: true,
} as const satisfies RouteContract;

/** Adds one of the hub's own rules to the workspace, to be changed there. */
export const changeDefaultRuleRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/default-rules',
  body: z.object({ name: z.enum(defaultRuleNames) }),
  response: itemDetailSchema,
} as const satisfies RouteContract;

const projectChangeSchema = itemSchema.extend({
  /**
   * - `replaced`: the project has its own version of it.
   * - `added`: only the project has it.
   * - `off`: the project goes without it.
   */
  change: z.enum(['replaced', 'added', 'off']),
  /** What would be used without this change. Null when the workspace has nothing of this name. */
  insteadOf: z.enum(['workspace', 'default']).nullable(),
});

export type ProjectChange = z.infer<typeof projectChangeSchema>;

const inheritedItemSchema = itemSchema.extend({
  /** From the shared library, where the workspace switched it on. */
  shared: z.boolean(),
});

export type InheritedItem = z.infer<typeof inheritedItemSchema>;

/** How a project differs from its workspace, and what it takes from there as it is. */
export const listProjectLibraryRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/projects/:projectId/library',
  response: z.object({
    changes: z.array(projectChangeSchema),
    inherited: z.array(inheritedItemSchema),
    /** The hub's own rules that neither the project nor its workspace takes the place of. */
    defaults: z.array(z.object({ name: z.enum(defaultRuleNames), text: z.string() })),
  }),
} as const satisfies RouteContract;

/** Copies what the project inherits, to be changed there. */
export const replaceInProjectRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/projects/:projectId/replaced-items',
  body: z.object({ kind: kindSchema, name: itemNameSchema }),
  response: itemDetailSchema,
} as const satisfies RouteContract;

export const switchInProjectRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/projects/:projectId/switched-items',
  body: z.object({ kind: kindSchema, name: itemNameSchema, on: z.boolean() }),
  response: doneSchema,
} as const satisfies RouteContract;
