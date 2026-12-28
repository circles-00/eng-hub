import { livePath } from '@eng/contracts';
import { refused } from '@eng/core';
import type { Hono } from 'hono';
import { refuse } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';

/**
 * Opens the socket. The session, the origin and the workspace were checked before this, as for
 * every other request.
 */
export function addLiveRoute(app: Hono<HubEnv>): void {
  app.get(livePath, (c) => {
    const data = { workspaceId: c.get('workspace').id, tokenHash: c.get('session').tokenHash };
    if (c.env.server?.upgrade(c.req.raw, { data })) return new Response(null);
    return refuse(c, refused('invalid', 'This address is for a WebSocket.').problem);
  });
}
