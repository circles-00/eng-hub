import {
  addPasskeyRoute,
  changePasswordRoute,
  listPasskeysRoute,
  listSessionsRoute,
  logInRoute,
  logInWithPasskeyRoute,
  loginStatusRoute,
  logOutRoute,
  passkeyCreationRoute,
  passkeyRequestRoute,
  removePasskeyRoute,
  revokeSessionRoute,
  setUpRoute,
} from '@eng/contracts';
import {
  type Clock,
  createPasswordLogin,
  done,
  endSessions,
  listSessions,
  type PasskeyRepository,
  type PasswordRepository,
  type Result,
  refused,
  revokeSession,
  type SessionRepository,
  startSession,
} from '@eng/core';
import type { Context, Hono } from 'hono';
import { addRoute } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';
import { deleteSessionCookie, readSession, setSessionCookie } from '../http/session-cookie';
import type { Logger } from '../logger';
import { argon2Hasher } from './argon2-hasher';
import { describeDevice } from './describe-device';
import { createPasskeyLogin } from './passkeys';

export interface LoginOptions {
  passwords: PasswordRepository;
  sessions: SessionRepository;
  passkeys: PasskeyRepository;
  clock: Clock;
  setupCode: string;
  publicOrigin: string | undefined;
  logger: Logger;
}

/** `addOpen` adds what works without a session. What `addSignedIn` adds needs one. */
export function createLoginRoutes(options: LoginOptions) {
  const { passwords, sessions, passkeys, clock, setupCode, publicOrigin } = options;
  const passwordLogin = createPasswordLogin({ passwords, hasher: argon2Hasher, clock, setupCode });
  const passkeyLogin = createPasskeyLogin(options);

  function signInIfDone(result: Result<{ done: true }>, c: Context): Result<{ done: true }> {
    if (result.ok) setSessionCookie(c, startSession({ sessions, clock }, deviceOf(c)));
    return result;
  }

  // Passkeys belong to a host name. The origin was checked before any handler runs.
  function addressOf(c: Context) {
    const origin = c.req.header('origin') ?? publicOrigin ?? new URL(c.req.url).origin;
    return { origin, host: new URL(origin).hostname };
  }

  function stateFor(c: Context) {
    if (!passwordLogin.isSetUp()) return 'needs_setup';
    return readSession(c, { sessions, clock }) ? 'signed_in' : 'signed_out';
  }

  return {
    addOpen(app: Hono<HubEnv>): void {
      addRoute(app, loginStatusRoute, (_, c) =>
        done({ state: stateFor(c), hasPasskey: passkeyLogin.existsFor(addressOf(c).host) }),
      );
      addRoute(app, setUpRoute, async ({ body }, c) =>
        signInIfDone(await passwordLogin.setUp(body.code, body.password), c),
      );
      addRoute(app, logInRoute, async ({ body }, c) =>
        signInIfDone(await passwordLogin.logIn(body.password), c),
      );
      addRoute(app, passkeyRequestRoute, (_, c) => passkeyLogin.startLogIn(addressOf(c).host));
      addRoute(app, logInWithPasskeyRoute, async ({ body }, c) =>
        signInIfDone(await passkeyLogin.finishLogIn(body, addressOf(c)), c),
      );
    },

    addSignedIn(app: Hono<HubEnv>): void {
      addRoute(app, logOutRoute, (_, c) => {
        sessions.remove(c.get('session').id);
        deleteSessionCookie(c);
        return done({ done: true });
      });
      addRoute(app, changePasswordRoute, async ({ body }, c) => {
        const result = await passwordLogin.change(body.current, body.password);
        if (result.ok) endSessions(sessions, c.get('session').id);
        return result;
      });
      addRoute(app, listSessionsRoute, (_, c) =>
        done({ sessions: listSessions({ sessions, clock }, c.get('session').id) }),
      );
      addRoute(app, revokeSessionRoute, ({ params }) => revokeSession(sessions, params.sessionId));
      addRoute(app, listPasskeysRoute, () => done({ passkeys: passkeys.list() }));
      addRoute(app, passkeyCreationRoute, (_, c) =>
        passkeyLogin.startAdding(addressOf(c).host, c.get('session').id),
      );
      addRoute(app, addPasskeyRoute, ({ body }, c) =>
        passkeyLogin.finishAdding(body, {
          ...addressOf(c),
          sessionId: c.get('session').id,
          device: deviceOf(c),
        }),
      );
      addRoute(app, removePasskeyRoute, ({ params }) =>
        passkeys.remove(params.passkeyId)
          ? done({ done: true })
          : refused('not_found', 'This passkey was already removed.'),
      );
    },
  };
}

function deviceOf(c: Context): string {
  return describeDevice(c.req.header('user-agent'));
}
