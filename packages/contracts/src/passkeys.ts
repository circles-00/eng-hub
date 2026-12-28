import { z } from 'zod';
import { doneSchema } from './done';
import type { RouteContract } from './route';

// The WebAuthn JSON types, reduced to the parts the hub sends or reads:
// https://www.w3.org/TR/webauthn-3/#sctn-parseCreationOptionsFromJSON

const base64url = z
  .string()
  .max(20_000)
  .regex(/^[\w-]*$/);

const credentialSchema = z.object({
  id: base64url,
  rawId: base64url,
  type: z.literal('public-key'),
  clientExtensionResults: z.looseObject({}),
});

const userVerification = z.literal('required');

const passkeySchema = z.object({
  id: z.string(),
  /** The device it was made on, such as "Safari on iPhone". */
  name: z.string(),
  /** The host name it works on. */
  host: z.string(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
});

export type PasskeySummary = z.infer<typeof passkeySchema>;

export const listPasskeysRoute = {
  method: 'GET',
  path: '/api/passkeys',
  response: z.object({ passkeys: z.array(passkeySchema) }),
} as const satisfies RouteContract;

export const passkeyCreationRoute = {
  method: 'POST',
  path: '/api/passkeys/options',
  response: z.object({
    challenge: base64url,
    rp: z.object({ id: z.string(), name: z.string() }),
    user: z.object({ id: base64url, name: z.string(), displayName: z.string() }),
    pubKeyCredParams: z.array(z.object({ alg: z.number(), type: z.literal('public-key') })),
    timeout: z.number(),
    excludeCredentials: z.array(z.object({ id: base64url, type: z.literal('public-key') })),
    authenticatorSelection: z.object({
      residentKey: z.literal('required'),
      requireResidentKey: z.literal(true),
      userVerification,
    }),
    attestation: z.literal('none'),
  }),
} as const satisfies RouteContract;

export const addPasskeyRoute = {
  method: 'POST',
  path: '/api/passkeys',
  body: credentialSchema.extend({
    response: z.object({ clientDataJSON: base64url, attestationObject: base64url }),
  }),
  response: doneSchema,
} as const satisfies RouteContract;

export const removePasskeyRoute = {
  method: 'DELETE',
  path: '/api/passkeys/:passkeyId',
  response: doneSchema,
} as const satisfies RouteContract;

export const passkeyRequestRoute = {
  method: 'POST',
  path: '/api/login/passkey/options',
  response: z.object({
    challenge: base64url,
    rpId: z.string(),
    timeout: z.number(),
    userVerification,
  }),
} as const satisfies RouteContract;

export const logInWithPasskeyRoute = {
  method: 'POST',
  path: '/api/login/passkey',
  body: credentialSchema.extend({
    response: z.object({
      clientDataJSON: base64url,
      authenticatorData: base64url,
      signature: base64url,
    }),
  }),
  response: doneSchema,
} as const satisfies RouteContract;
