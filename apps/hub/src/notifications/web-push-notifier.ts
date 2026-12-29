import { randomBytes, type webcrypto } from 'node:crypto';
import type {
  NotificationMessage,
  NotificationStore,
  Notifier,
  StoredPushSubscription,
} from '@eng/core';
import type { Logger } from '../logger';

const encoder = new TextEncoder();

export interface WebPushOptions {
  store: NotificationStore;
  /** VAPID subject, e.g. `https://hub.example.ts.net` or `mailto:hub@eng-system.local`. */
  subject: string;
  logger: Logger;
  sendRequest?: typeof fetch | undefined;
}

/**
 * Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID) implementation of `Notifier` using Web Crypto.
 * Generates and persists a VAPID P-256 keypair in `hub.sqlite` on first startup.
 */
export async function createWebPushNotifier({
  store,
  subject,
  logger,
  sendRequest = fetch,
}: WebPushOptions): Promise<Notifier> {
  const { publicKey, privateKey } = await loadOrCreateVapidKeys(store);

  return {
    publicKey,
    async send(message: NotificationMessage): Promise<void> {
      const subscriptions = store.listSubscriptions();
      if (subscriptions.length === 0) return;

      const payloadBytes = encoder.encode(JSON.stringify(message));
      await Promise.all(
        subscriptions.map(async (sub) => {
          try {
            const response = await pushToSubscription({
              subscription: sub,
              payload: payloadBytes,
              publicKey,
              privateKey,
              subject,
              sendRequest,
            });
            if (response.status === 404 || response.status === 410) {
              store.removeSubscriptionByEndpoint(sub.endpoint);
              logger.info(
                { endpoint: safeOrigin(sub.endpoint) },
                'removed expired push subscription',
              );
            } else if (!response.ok) {
              logger.warn(
                { status: response.status, endpoint: safeOrigin(sub.endpoint) },
                'push service rejected notification',
              );
            }
          } catch (error) {
            logger.warn({ err: error, endpoint: safeOrigin(sub.endpoint) }, 'push delivery failed');
          }
        }),
      );
    },
  };
}

async function loadOrCreateVapidKeys(store: NotificationStore): Promise<{
  publicKey: string;
  privateKey: CryptoKey;
}> {
  const existing = store.readVapidKeys();
  if (existing) {
    const jwk = JSON.parse(existing.privateKeyJwk) as webcrypto.JsonWebKey;
    const privateKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign'],
    );
    return { publicKey: existing.publicKey, privateKey };
  }

  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const rawPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const privateKeyJwk = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
  const publicKey = toBase64Url(rawPublic);
  store.saveVapidKeys({ publicKey, privateKeyJwk });
  return { publicKey, privateKey: pair.privateKey };
}

async function pushToSubscription({
  subscription,
  payload,
  publicKey,
  privateKey,
  subject,
  sendRequest,
}: {
  subscription: StoredPushSubscription;
  payload: Uint8Array<ArrayBuffer>;
  publicKey: string;
  privateKey: CryptoKey;
  subject: string;
  sendRequest: typeof fetch;
}): Promise<Response> {
  const audience = new URL(subscription.endpoint).origin;
  const jwt = await signVapidJwt({ audience, subject, privateKey });
  const encrypted = await encryptAes128Gcm(
    payload,
    fromBase64Url(subscription.p256dh),
    fromBase64Url(subscription.auth),
  );

  return sendRequest(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${publicKey}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
    },
    body: encrypted,
  });
}

async function signVapidJwt({
  audience,
  subject,
  privateKey,
}: {
  audience: string;
  subject: string;
  privateKey: CryptoKey;
}): Promise<string> {
  const header = toBase64Url(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60;
  const claims = toBase64Url(encoder.encode(JSON.stringify({ aud: audience, exp, sub: subject })));
  const input = `${header}.${claims}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoder.encode(input)),
  );
  return `${input}.${toBase64Url(signature)}`;
}

/**
 * Encrypts a Web Push payload using RFC 8291 (`aes128gcm` content coding).
 */
export async function encryptAes128Gcm(
  plaintext: Uint8Array<ArrayBuffer>,
  uaPublicBytes: Uint8Array<ArrayBuffer>,
  authSecret: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const salt = new Uint8Array(randomBytes(16));
  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey));
  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeys.privateKey, 256),
  );

  // RFC 8291 Section 3.3: IKM = HKDF(salt=auth_secret, ikm=ecdh_secret, info="WebPush: info\0" || ua_pub || as_pub, 32)
  const keyInfo = concat(encoder.encode('WebPush: info\0'), uaPublicBytes, asPublicBytes);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);

  // RFC 8188 Section 2.2/2.3: CEK (16 bytes) and Nonce (12 bytes)
  const cek = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 12);

  // Append record delimiter 0x02 (last record)
  const padded = concat(plaintext, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, padded),
  );

  // Header: salt (16) || rs (4, uint32be=4096) || idlen (1, =65) || keyid (65, asPublicBytes)
  const header = new Uint8Array(16 + 4 + 1 + asPublicBytes.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublicBytes.length;
  header.set(asPublicBytes, 21);

  return concat(header, ciphertext);
}

async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

function concat(...arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

export function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const buf = Buffer.from(text, 'base64url');
  const out = new Uint8Array(buf.byteLength);
  out.set(buf);
  return out;
}

function safeOrigin(endpoint: string): string {
  try {
    return new URL(endpoint).origin;
  } catch {
    return 'invalid-endpoint';
  }
}
