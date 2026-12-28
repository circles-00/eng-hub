import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { listPasskeysRoute, passkeyCreationRoute, passkeyRequestRoute } from '@eng/contracts';
import { createFakeClock } from '@eng/testing';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { createTestHub, messageFrom, readAs, sessionFrom, type TestHub } from '../test-hub';
import { challengeLifeMs } from './challenges';

const origin = 'http://localhost';
const clock = createFakeClock();
let hub: TestHub;
let session: string;

beforeEach(async () => {
  hub = await createTestHub({ clock });
  session = await hub.setUp();
});

afterEach(() => hub.close());

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest();

/** Answers as a security key does: https://www.w3.org/TR/webauthn-3/#sctn-authenticator-data */
function createAuthenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const credentialId = randomBytes(16);
  const id = credentialId.toString('base64url');
  const credential = { id, rawId: id, type: 'public-key', clientExtensionResults: {} };
  let counter = 0;

  const clientData = (type: string, challenge: string, from: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin: from, crossOrigin: false }));
  function authenticatorData(host: string, flags: number) {
    counter += 1;
    const count = Buffer.alloc(4);
    count.writeUInt32BE(counter);
    return Buffer.concat([sha256(host), Buffer.from([flags]), count]);
  }

  return {
    create(challenge: string, { from = origin, host = 'localhost' } = {}) {
      const { x = '', y = '' } = publicKey.export({ format: 'jwk' });
      const coseKey = isoCBOR.encode(
        new Map<number, number | Uint8Array>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, new Uint8Array(Buffer.from(x, 'base64url'))],
          [-3, new Uint8Array(Buffer.from(y, 'base64url'))],
        ]),
      );
      const authData = Buffer.concat([
        authenticatorData(host, 0b0100_0101),
        Buffer.alloc(16),
        Buffer.from([0, credentialId.length]),
        credentialId,
        coseKey,
      ]);
      const attestation = isoCBOR.encode(
        new Map<string, string | Uint8Array | Map<string, string>>([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', new Uint8Array(authData)],
        ]),
      );
      return {
        ...credential,
        response: {
          clientDataJSON: clientData('webauthn.create', challenge, from).toString('base64url'),
          attestationObject: Buffer.from(attestation).toString('base64url'),
        },
      };
    },
    get(challenge: string, { from = origin, verifiedUser = true } = {}) {
      const data = authenticatorData('localhost', verifiedUser ? 0b0101 : 0b0001);
      const client = clientData('webauthn.get', challenge, from);
      return {
        ...credential,
        response: {
          clientDataJSON: client.toString('base64url'),
          authenticatorData: data.toString('base64url'),
          signature: sign('sha256', Buffer.concat([data, sha256(client)]), privateKey).toString(
            'base64url',
          ),
        },
      };
    },
  };
}

async function addingChallenge(): Promise<string> {
  const response = await hub.request('POST', '/api/passkeys/options', { session });
  return (await readAs(passkeyCreationRoute, response)).challenge;
}

async function logInChallenge(): Promise<string> {
  const response = await hub.request('POST', '/api/login/passkey/options');
  return (await readAs(passkeyRequestRoute, response)).challenge;
}

const add = (body: unknown) => hub.request('POST', '/api/passkeys', { session, body });
const logIn = (body: unknown) => hub.request('POST', '/api/login/passkey', { body });

async function addPasskey() {
  const authenticator = createAuthenticator();
  expect((await add(authenticator.create(await addingChallenge()))).status).toBe(200);
  return authenticator;
}

test('a passkey signs in without the password, until it is removed', async () => {
  const authenticator = await addPasskey();
  const status = await (await hub.request('GET', '/api/login')).json();
  expect(status).toEqual({ state: 'signed_out', hasPasskey: true });

  const passkeySession = sessionFrom(await logIn(authenticator.get(await logInChallenge())));
  const listed = await hub.request('GET', '/api/passkeys', { session: passkeySession });
  const { passkeys } = await readAs(listPasskeysRoute, listed);
  expect(passkeys).toEqual([
    {
      id: expect.any(String),
      name: 'Unknown browser',
      host: 'localhost',
      createdAt: clock.now().toISOString(),
      lastUsedAt: clock.now().toISOString(),
    },
  ]);

  await hub.request('DELETE', `/api/passkeys/${passkeys[0]?.id}`, { session });
  expect((await logIn(authenticator.get(await logInChallenge()))).status).toBe(403);
});

test('a passkey removed while it signs in starts no session', async () => {
  const authenticator = await addPasskey();
  const answer = authenticator.get(await logInChallenge());
  const { passkeys, sessions } = hub.storage.login;
  const { find } = passkeys;
  const finding = spyOn(passkeys, 'find').mockImplementationOnce((id) => {
    const passkey = find(id);
    passkeys.remove(id);
    return passkey;
  });
  const response = await logIn(answer);
  finding.mockRestore();
  expect(response.status).toBe(403);
  expect(sessions.list()).toHaveLength(1);
});

test('a device signed out while it adds a passkey adds none', async () => {
  const answer = createAuthenticator().create(await addingChallenge());
  const { passkeys, sessions } = hub.storage.login;
  const { find } = passkeys;
  // The hub looks for a duplicate only once the answer is verified.
  const finding = spyOn(passkeys, 'find').mockImplementationOnce((id) => {
    for (const { id } of sessions.list()) sessions.remove(id);
    return find(id);
  });
  const response = await add(answer);
  finding.mockRestore();
  expect(response.status).toBe(401);
  expect(passkeys.list()).toEqual([]);
});

test('an answer works once', async () => {
  const authenticator = await addPasskey();
  const answer = authenticator.get(await logInChallenge());
  expect((await logIn(answer)).status).toBe(200);
  expect((await logIn(answer)).status).toBe(403);
});

test('an answer is refused when it is late, forged, for another site or without the user', async () => {
  const authenticator = await addPasskey();
  const other = createAuthenticator();

  const late = authenticator.get(await logInChallenge());
  clock.advance(challengeLifeMs);
  expect((await logIn(late)).status).toBe(403);

  const real = authenticator.get(await logInChallenge());
  const { signature } = other.get(await logInChallenge()).response;
  const forged = { ...real, response: { ...real.response, signature } };
  expect((await logIn(forged)).status).toBe(403);

  const elsewhere = { from: 'https://evil.example' };
  expect((await logIn(authenticator.get(await logInChallenge(), elsewhere))).status).toBe(403);
  const unverified = { verifiedUser: false };
  expect((await logIn(authenticator.get(await logInChallenge(), unverified))).status).toBe(403);
  expect((await logIn(authenticator.get('made-up'))).status).toBe(403);
  expect((await logIn(other.get(await logInChallenge()))).status).toBe(403);
});

test('a challenge for signing in cannot add a passkey', async () => {
  const authenticator = createAuthenticator();
  expect((await add(authenticator.create(await logInChallenge()))).status).toBe(400);
  const elsewhere = { host: 'evil.example' };
  expect((await add(authenticator.create(await addingChallenge(), elsewhere))).status).toBe(400);
  expect(hub.storage.login.passkeys.list()).toEqual([]);
});

test('an address without a name says why it cannot have passkeys', async () => {
  const response = await hub.app.request('/api/passkeys/options', {
    method: 'POST',
    headers: {
      host: '127.0.0.1:4400',
      origin: 'http://127.0.0.1:4400',
      cookie: `__Host-eng-session=${session}`,
    },
  });
  expect(response.status).toBe(400);
  expect(await messageFrom(response)).toContain('localhost');
});
