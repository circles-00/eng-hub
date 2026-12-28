import { refused } from '@eng/core';
import type { MiddlewareHandler } from 'hono';
import { refuse } from './add-route';

const readingMethods = ['GET', 'HEAD', 'OPTIONS'];
const thisComputer = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Refuses changes asked for by another site. Browsers always name the page's origin on them.
 * Without a public origin only this computer is accepted, so that a foreign name that resolves
 * to it (DNS rebinding) doesn't count as the hub.
 */
export function checkOrigin(publicOrigin: string | undefined): MiddlewareHandler {
  return async (c, next) => {
    const origin = c.req.header('origin');
    // A socket starts as a GET, and browsers let any site open one.
    const onlyReads =
      readingMethods.includes(c.req.method) && c.req.header('upgrade') === undefined;
    if (onlyReads || isHub(origin, c.req.header('host'))) {
      return next();
    }
    return refuse(c, refused('forbidden', 'This request did not come from the hub.').problem);
  };

  function isHub(origin: string | undefined, host: string | undefined): boolean {
    if (origin === undefined || !URL.canParse(origin)) return false;
    if (origin === publicOrigin) return true;
    const url = new URL(origin);
    return thisComputer.includes(url.hostname) && url.host === host;
  }
}
