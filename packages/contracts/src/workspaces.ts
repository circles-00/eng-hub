import { z } from 'zod';
import type { RouteContract } from './route';

export const workspaceColours = [
  'cobalt',
  'teal',
  'indigo',
  'plum',
  'magenta',
  'graphite',
] as const;

const colourSchema = z.enum(workspaceColours);

export type WorkspaceColour = z.infer<typeof colourSchema>;

export const workspaceNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter a name.')
  .max(60, 'Use at most 60 characters.');

const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  colour: colourSchema,
  /** Nothing in it can be changed until it is restored. */
  archived: z.boolean(),
  /** Its data is missing or can't be read. */
  damaged: z.boolean(),
});

export type Workspace = z.infer<typeof workspaceSchema>;

export const listWorkspacesRoute = {
  method: 'GET',
  path: '/api/workspaces',
  response: z.object({ workspaces: z.array(workspaceSchema) }),
} as const satisfies RouteContract;

export const createWorkspaceRoute = {
  method: 'POST',
  path: '/api/workspaces',
  body: z.object({ name: workspaceNameSchema, colour: colourSchema }),
  response: workspaceSchema,
} as const satisfies RouteContract;

export const changeWorkspaceRoute = {
  method: 'PATCH',
  path: '/api/workspaces/:workspaceId',
  body: z.object({
    name: workspaceNameSchema.optional(),
    colour: colourSchema.optional(),
    archived: z.boolean().optional(),
  }),
  response: workspaceSchema,
} as const satisfies RouteContract;
