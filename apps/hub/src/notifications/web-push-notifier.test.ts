import { expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import type { SentNotification } from '@eng/core';
import { createFakeNotificationStore, testNotifier } from '@eng/testing';
import pino from 'pino';
import { createWebPushNotifier, toBase64Url } from './web-push-notifier';

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** Decrypts an RFC 8291 aes128gcm body using the subscriber's ECDH private key and auth secret. */
async function decryptAes128Gcm(
  body: Uint8Array<ArrayBuffer>,
  uaPrivateKey: CryptoKey,
  uaPublicBytes: Uint8Array<ArrayBuffer>,
  authSecret: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const salt = body.slice(0, 16);
  const idLen = body[20] ?? 0;
  const asPublicBytes = body.slice(21, 21 + idLen);
  const ciphertext = body.slice(21 + idLen);

  const asPublicKey = await crypto.subtle.importKey(
    'raw',
    asPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: asPublicKey }, uaPrivateKey, 256),
  );
  const keyInfo = new Uint8Array(
    'WebPush: info\0'.length + uaPublicBytes.length + asPublicBytes.length,
  );
  keyInfo.set(encoder.encode('WebPush: info\0'), 0);
  keyInfo.set(uaPublicBytes, 'WebPush: info\0'.length);
  keyInfo.set(asPublicBytes, 'WebPush: info\0'.length + uaPublicBytes.length);

  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 12);
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const padded = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, ciphertext),
  );
  // Strip trailing 0x02 delimiter (and any 0x00 padding)
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  expect(padded[end]).toBe(2);
  return decoder.decode(padded.slice(0, end));
}

async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8),
  );
}

testNotifier('web-push', async () => {
  const store = createFakeNotificationStore();
  const uaKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const uaPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', uaKeys.publicKey));
  const authSecret = new Uint8Array(randomBytes(16));
  store.saveSubscription({
    id: 'sub-1',
    endpoint: 'https://push.example.test/sub/1',
    p256dh: toBase64Url(uaPublicBytes),
    auth: toBase64Url(authSecret),
    createdAt: '2026-01-10T09:00:00.000Z',
  });

  const received: SentNotification[] = [];
  const fakeFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    expect(headers.get('content-encoding')).toBe('aes128gcm');
    expect(headers.get('authorization')).toStartWith('vapid t=');
    const body = init?.body as Uint8Array<ArrayBuffer>;
    const plaintext = await decryptAes128Gcm(body, uaKeys.privateKey, uaPublicBytes, authSecret);
    received.push(JSON.parse(plaintext) as SentNotification);
    return new Response(null, { status: 201 });
  }) as typeof fetch;

  const notifier = await createWebPushNotifier({
    store,
    subject: 'https://hub.example.ts.net',
    logger: pino({ level: 'silent' }),
    sendRequest: fakeFetch,
  });

  return {
    notifier,
    delivered: () => received,
  };
});

test('removes expired subscriptions when push service returns 410 Gone', async () => {
  const store = createFakeNotificationStore();
  const uaKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const uaPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', uaKeys.publicKey));
  const authSecret = new Uint8Array(randomBytes(16));
  store.saveSubscription({
    id: 'sub-gone',
    endpoint: 'https://push.example.test/sub/gone',
    p256dh: toBase64Url(uaPublicBytes),
    auth: toBase64Url(authSecret),
    createdAt: '2026-01-10T09:00:00.000Z',
  });

  const notifier = await createWebPushNotifier({
    store,
    subject: 'https://hub.example.ts.net',
    logger: pino({ level: 'silent' }),
    sendRequest: (async () => new Response(null, { status: 410 })) as unknown as typeof fetch,
  });

  await notifier.send({
    id: 'notice-1',
    workspaceId: 'work',
    kind: 'agent_finished',
    title: 'Done',
    body: 'Finished',
    url: '/w/work/agents/a1',
    tag: 'agent-a1',
  });
  expect(store.listSubscriptions()).toHaveLength(0);
});
