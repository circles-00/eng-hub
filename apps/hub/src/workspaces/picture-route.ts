import { readPictureRoute } from '@eng/contracts';
import type { Agents } from '@eng/core';
import type { Hono } from 'hono';
import { refuse } from '../http/add-route';
import type { HubEnv } from '../http/hub-env';

/** The only route that answers with a file from a machine. Its type never comes from there. */
export const pictureRoute = (agents: Agents) => (app: Hono<HubEnv>) =>
  app.get(readPictureRoute.path, async (c) => {
    const { agentId, name } = c.req.param();
    const picture = await agents.readPicture(c.get('workspace'), agentId, name);
    if (!picture.ok) return refuse(c, picture.problem);
    const { type, content } = picture.value;
    return c.body(content, 200, {
      'Content-Type': type,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
    });
  });
