import { type LookupAddress, lookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import type { CalendarFeedRead, CalendarFeeds } from '@eng/core';
import { isPublicAddress } from './public-address';

const timeoutMs = 15_000;
const mostBytes = 5_000_000;
const mostRedirects = 3;
const localAddress = 'This address leads to a local network. Use a calendar on the internet.';

interface CalendarFeedOptions {
  /** For tests, whose calendars are on this computer. */
  allowLocal?: boolean;
  resolve?: (host: string) => Promise<LookupAddress[]>;
}

type Hop = CalendarFeedRead | { redirect: string };

/**
 * The hub sits inside the user's private networks, so a feed may only come from the internet.
 * Each hop is checked, and the connection goes to the very address that was checked.
 */
export function createCalendarFeeds({
  allowLocal = false,
  resolve = resolveHost,
}: CalendarFeedOptions = {}): CalendarFeeds {
  function refusal(url: URL): string | null {
    if (allowLocal) return null;
    if (url.protocol !== 'https:') return 'Calendar feeds must use HTTPS (or webcal://).';
    return isLocalName(url.hostname) ? localAddress : null;
  }

  async function readHop(
    url: URL,
    headers: Record<string, string>,
    signal: AbortSignal,
  ): Promise<Hop> {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(host)
      ? [{ address: host, family: isIP(host) }]
      : await untilAborted(resolve(host), signal);
    if (!allowLocal && !addresses.every(({ address }) => isPublicAddress(address))) {
      return { ok: false, message: localAddress };
    }
    const [target] = addresses;
    if (!target) return { ok: false, message: unreachable };

    return new Promise((settle, reject) => {
      const request = (url.protocol === 'https:' ? https : http).get(
        url,
        {
          headers,
          signal,
          agent: false,
          // TLS is still checked for the host's name. Only the look-up is replaced.
          lookup: (_, { all }, callback) =>
            all ? callback(null, [target]) : callback(null, target.address, target.family),
        },
        (response) => {
          const { statusCode = 0 } = response;
          const { location } = response.headers;
          if (statusCode >= 300 && statusCode < 400 && location) {
            response.destroy();
            return settle({ redirect: location });
          }
          if (statusCode !== 200) {
            response.destroy();
            return settle({ ok: false, message: messageFor(statusCode) });
          }
          const chunks: Buffer[] = [];
          let size = 0;
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size <= mostBytes) return void chunks.push(chunk);
            settle({ ok: false, message: 'This calendar feed is larger than 5 MB.' });
            response.destroy();
          });
          response.on('end', () => settle({ ok: true, text: Buffer.concat(chunks).toString() }));
          response.on('error', reject);
        },
      );
      request.on('error', reject);
    });
  }

  return {
    refusal,
    async read({ url: first, headers }) {
      const signal = AbortSignal.timeout(timeoutMs);
      let url = new URL(first);
      let ownHeaders = headers;
      try {
        for (let hop = 0; hop <= mostRedirects; hop += 1) {
          const refused = refusal(url);
          if (refused) return { ok: false, message: refused };
          const answer = await readHop(url, ownHeaders, signal);
          if (!('redirect' in answer)) return answer;
          if (!URL.canParse(answer.redirect, url.href)) break;
          const next = new URL(answer.redirect, url);
          if (next.origin !== url.origin) {
            // The password is for the server the user named.
            const { Authorization: _, ...others } = ownHeaders;
            ownHeaders = others;
          }
          url = next;
        }
        return { ok: false, message: 'The calendar server redirected the hub too often.' };
      } catch {
        // The error may name the address, which is a secret.
        const message = signal.aborted
          ? 'The calendar server did not answer in time.'
          : unreachable;
        return { ok: false, message };
      }
    },
  };
}

const unreachable = 'Could not reach the calendar server.';

function messageFor(status: number): string {
  return status === 401 || status === 403
    ? `The calendar server refused access (HTTP ${status}). Check the ICS link or credentials.`
    : `The calendar server answered HTTP ${status}.`;
}

/** An address in numbers, a name without a dot, or an ending that only local networks use. */
function isLocalName(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.+$/, '');
  return (
    name.startsWith('[') ||
    isIP(name) !== 0 ||
    !name.includes('.') ||
    /\.(localhost|local|localdomain|internal|intranet|lan|home|corp|private|home\.arpa)$/.test(name)
  );
}

function resolveHost(host: string): Promise<LookupAddress[]> {
  return new Promise((settle, reject) => {
    lookup(host, { all: true }, (error, addresses) => (error ? reject(error) : settle(addresses)));
  });
}

function untilAborted<Value>(work: Promise<Value>, signal: AbortSignal): Promise<Value> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  ]);
}
