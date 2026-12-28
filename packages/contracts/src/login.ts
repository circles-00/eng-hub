import { z } from 'zod';
import { doneSchema } from './done';
import type { RouteContract } from './route';

export const newPasswordSchema = z
  .string()
  .min(12, 'Use at least 12 characters.')
  .max(200, 'Use at most 200 characters.')
  .refine((password) => new Set(password).size >= 5, 'Use more different characters.');

export const loginStatusRoute = {
  method: 'GET',
  path: '/api/login',
  response: z.object({
    state: z.enum(['needs_setup', 'signed_out', 'signed_in']),
    /** Whether a passkey made for this address could sign in. */
    hasPasskey: z.boolean(),
  }),
} as const satisfies RouteContract;

export const setUpRoute = {
  method: 'POST',
  path: '/api/setup',
  body: z.object({
    code: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, 'Enter the setup code.')
      .max(100, 'Not a setup code.'),
    password: newPasswordSchema,
  }),
  response: doneSchema,
} as const satisfies RouteContract;

export const logInRoute = {
  method: 'POST',
  path: '/api/login',
  body: z.object({ password: z.string().min(1, 'Enter your password.').max(200) }),
  response: doneSchema,
} as const satisfies RouteContract;

export const changePasswordRoute = {
  method: 'POST',
  path: '/api/password',
  body: z.object({
    current: z.string().min(1, 'Enter your current password.').max(200),
    password: newPasswordSchema,
  }),
  response: doneSchema,
} as const satisfies RouteContract;

export const logOutRoute = {
  method: 'POST',
  path: '/api/logout',
  response: doneSchema,
} as const satisfies RouteContract;

const sessionSchema = z.object({
  id: z.string(),
  /** Such as "Chrome on Android". */
  device: z.string(),
  signedInAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
  current: z.boolean(),
});

export type Session = z.infer<typeof sessionSchema>;

export const listSessionsRoute = {
  method: 'GET',
  path: '/api/sessions',
  response: z.object({ sessions: z.array(sessionSchema) }),
} as const satisfies RouteContract;

export const revokeSessionRoute = {
  method: 'DELETE',
  path: '/api/sessions/:sessionId',
  response: doneSchema,
} as const satisfies RouteContract;
