import { isIP } from 'node:net';
import type {
  addPasskeyRoute,
  logInWithPasskeyRoute,
  passkeyCreationRoute,
  passkeyRequestRoute,
  RouteBody,
  RouteResponse,
} from '@eng/contracts';
import { type Clock, done, type LoginStore, type Result, refused, startSession } from '@eng/core';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { Logger } from '../logger';
import { challengeLifeMs, createChallenges } from './challenges';

const hubName = 'eng-system';
const logInPurpose = 'log in';
// The hub has one user, so every passkey is for the same account.
const userId = new TextEncoder().encode(hubName);

interface Options {
  login: LoginStore;
  clock: Clock;
  logger: Logger;
}

export function createPasskeyLogin({ login, clock, logger }: Options) {
  const { passkeys, sessions } = login;
  const challenges = createChallenges(clock);
  const addPurpose = (sessionId: string) => `add in ${sessionId}`;
  const madeFor = (host: string) => passkeys.list().filter((passkey) => passkey.host === host);

  /** The library throws when a response is wrong, which is an answer here and not a fault. */
  async function verified<Verification>(verify: () => Promise<Verification>) {
    try {
      return await verify();
    } catch (error) {
      logger.warn({ err: error }, 'passkey refused');
      return undefined;
    }
  }

  return {
    existsFor: (host: string): boolean => madeFor(host).length > 0,

    async startAdding(
      host: string,
      sessionId: string,
    ): Promise<Result<RouteResponse<typeof passkeyCreationRoute>>> {
      if (isIP(host.replace(/^\[|\]$/g, '')) !== 0) {
        return refused(
          'invalid',
          'Passkeys need an address with a name. On this computer, open the hub at localhost.',
        );
      }
      const { challenge, user, pubKeyCredParams } = await generateRegistrationOptions({
        rpName: hubName,
        rpID: host,
        userID: userId,
        userName: hubName,
      });
      challenges.issue(challenge, addPurpose(sessionId));
      return done({
        challenge,
        rp: { id: host, name: hubName },
        user: { ...user, displayName: hubName },
        pubKeyCredParams,
        timeout: challengeLifeMs,
        excludeCredentials: madeFor(host).map(({ id }) => ({ id, type: 'public-key' })),
        authenticatorSelection: {
          residentKey: 'required',
          requireResidentKey: true,
          userVerification: 'required',
        },
        attestation: 'none',
      });
    },

    async finishAdding(
      response: RouteBody<typeof addPasskeyRoute>,
      from: { host: string; origin: string; sessionId: string; device: string },
    ): Promise<Result<{ done: true }>> {
      const verification = await verified(() =>
        verifyRegistrationResponse({
          response,
          expectedChallenge: (challenge) => challenges.use(challenge, addPurpose(from.sessionId)),
          expectedOrigin: from.origin,
          expectedRPID: from.host,
        }),
      );
      if (!verification?.verified) {
        return refused('invalid', 'The passkey could not be confirmed. Try adding it again.');
      }
      const { id, publicKey, counter } = verification.registrationInfo.credential;
      return login.atomically(() => {
        if (passkeys.find(id)) return refused('conflict', 'This passkey was added before.');
        // It would outlive a session that was ended while the browser made it.
        if (!sessions.list().some((session) => session.id === from.sessionId)) {
          return refused('signed_out', 'This device was signed out. Sign in first.');
        }
        passkeys.add({
          id,
          name: from.device,
          host: from.host,
          publicKey,
          counter,
          createdAt: clock.now().toISOString(),
          lastUsedAt: null,
        });
        return done({ done: true });
      });
    },

    async startLogIn(host: string): Promise<Result<RouteResponse<typeof passkeyRequestRoute>>> {
      const { challenge } = await generateAuthenticationOptions({ rpID: host });
      challenges.issue(challenge, logInPurpose);
      return done({
        challenge,
        rpId: host,
        timeout: challengeLifeMs,
        userVerification: 'required',
      });
    },

    async finishLogIn(
      response: RouteBody<typeof logInWithPasskeyRoute>,
      from: { host: string; origin: string; device: string },
    ): Promise<Result<{ token: string }>> {
      const passkey = passkeys.find(response.id);
      if (!passkey) return passkeyRefused();
      const verification = await verified(() =>
        verifyAuthenticationResponse({
          response,
          expectedChallenge: (challenge) => challenges.use(challenge, logInPurpose),
          expectedOrigin: from.origin,
          expectedRPID: from.host,
          credential: passkey,
        }),
      );
      if (!verification?.verified) return passkeyRefused();
      const counter = verification.authenticationInfo.newCounter;
      return login.atomically(() => {
        // It can be removed while its answer is checked.
        if (!passkeys.find(passkey.id)) return passkeyRefused();
        passkeys.markUsed(passkey.id, { counter, at: clock.now().toISOString() });
        return done({ token: startSession({ sessions, clock }, from.device) });
      });
    },
  };
}

function passkeyRefused() {
  return refused('forbidden', 'This passkey was not accepted. Use your password instead.');
}
