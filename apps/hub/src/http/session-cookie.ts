import {
  type Clock,
  findSession,
  refused,
  type SessionRepository,
  type StoredSession,
  sessionLengthMs,
} from '@eng/core';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { refuse } from './add-route';
import type { HubEnv } from './hub-env';

const name = 'eng-session';

// Browsers treat http://localhost as secure, so this works in development too.
const options = {
  prefix: 'host',
  path: '/',
  httpOnly: true,
  secure: true,
  sameSite: 'Strict',
} as const;

interface Stores {
  sessions: SessionRepository;
  clock: Clock;
}

export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, name, token, { ...options, maxAge: sessionLengthMs / 1000 });
}

export function deleteSessionCookie(c: Context): void {
  deleteCookie(c, name, options);
}

export function readSession(c: Context, stores: Stores): StoredSession | undefined {
  return findSession(stores, getCookie(c, name, 'host'));
}

export function requireSession(stores: Stores): MiddlewareHandler<HubEnv> {
  return async (c, next) => {
    const session = readSession(c, stores);
    if (!session) return refuse(c, refused('signed_out', 'Sign in to continue.').problem);
    c.set('session', session);
    return next();
  };
}
