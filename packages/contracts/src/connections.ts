import { z } from 'zod';
import { doneSchema } from './done';
import type { RouteContract } from './route';

export const connectionServices = ['github', 'gitlab', 'jira'] as const;

const serviceSchema = z.enum(connectionServices);

export type ConnectionService = z.infer<typeof serviceSchema>;

export const connectionLabelSchema = z
  .string()
  .trim()
  .min(1, 'Enter a label.')
  .max(60, 'Use at most 60 characters.');

export const connectionTokenSchema = z
  .string()
  .trim()
  .min(1, 'Paste the token.')
  .max(4000, 'This is too long to be a token.')
  .regex(/^\S*$/, 'A token has no spaces or line breaks.');

/** The token is never part of an answer. */
const connectionSchema = z.object({
  id: z.string(),
  service: serviceSchema,
  label: z.string(),
  /** `unreadable`: encrypted with a key this hub no longer has, so it must be replaced. */
  status: z.enum(['not_checked', 'unreadable']),
});

export type Connection = z.infer<typeof connectionSchema>;

export const listConnectionsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/connections',
  response: z.object({ connections: z.array(connectionSchema) }),
} as const satisfies RouteContract;

export const saveConnectionRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/connections',
  body: z.object({
    service: serviceSchema,
    label: connectionLabelSchema,
    token: connectionTokenSchema,
  }),
  response: connectionSchema,
} as const satisfies RouteContract;

export const replaceTokenRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/connections/:connectionId/token',
  body: z.object({ token: connectionTokenSchema }),
  response: connectionSchema,
} as const satisfies RouteContract;

export const removeConnectionRoute = {
  method: 'DELETE',
  path: '/api/w/:workspaceId/connections/:connectionId',
  response: doneSchema,
} as const satisfies RouteContract;
