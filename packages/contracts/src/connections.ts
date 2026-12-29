import { z } from 'zod';
import { doneSchema } from './done';
import type { RouteContract } from './route';

export const connectionServices = ['github', 'gitlab', 'jira', 'redmine'] as const;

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

/** Where a self-hosted GitLab or Jira site is, without a slash at the end. */
export const connectionAddressSchema = z
  .string()
  .trim()
  .max(255, 'This is too long to be an address.')
  .refine(isHttpsAddress, 'Write it as https://acme.atlassian.net or https://gitlab.example.com')
  .transform((address) => address.replace(/\/+$/, ''));

export const connectionEmailSchema = z
  .string()
  .trim()
  .max(255, 'This is too long to be an email address.')
  .email('Enter the email address of the Jira account.');

function isHttpsAddress(text: string): boolean {
  if (!URL.canParse(text)) return false;
  const { protocol, username, password, search, hash } = new URL(text);
  return protocol === 'https:' && !username && !password && !search && !hash;
}

const connectionCheckSchema = z.object({
  at: z.iso.datetime(),
  /** Who the token belongs to, or null when the check failed. */
  account: z.string().nullable(),
});

/** How asking the service about the token went the last time. */
export type ConnectionCheck = z.infer<typeof connectionCheckSchema>;

/** The token is never part of an answer. */
const connectionSchema = z.object({
  id: z.string(),
  service: serviceSchema,
  label: z.string(),
  /** Set for a self-hosted GitLab or a Jira Cloud site. */
  address: z.string().nullable(),
  /** Set for a Jira Cloud account only. */
  email: z.string().nullable(),
  /** Null until the token it has now was checked. */
  lastCheck: connectionCheckSchema.nullable(),
  /** `unreadable`: encrypted with a key this hub no longer has, so it must be replaced. */
  status: z.enum(['not_checked', 'works', 'failed', 'unreadable']),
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
    /** Required for Jira, optional for self-hosted GitLab, omitted for github.com and gitlab.com. */
    address: connectionAddressSchema.optional(),
    /** Required for Jira Cloud (Basic Auth account email). */
    email: connectionEmailSchema.optional(),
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

/** Asks the service who the token belongs to. */
export const checkConnectionRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/connections/:connectionId/check',
  response: z.object({ account: z.string() }),
} as const satisfies RouteContract;
