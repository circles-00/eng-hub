import { z } from 'zod';
import { agentEvents } from './agents';

/**
 * What happens in one workspace while a page is open, over a WebSocket. Every event carries the
 * whole state it is about, so a page that missed some is right again after the next.
 */
export const livePath = '/api/w/:workspaceId/live';

const machinesOnlineSchema = z.object({
  type: z.literal('machines_online'),
  /** By machine ID. */
  online: z.record(z.string(), z.boolean()),
});

export const liveEventSchema = z.discriminatedUnion('type', [machinesOnlineSchema, ...agentEvents]);

export type LiveEvent = z.infer<typeof liveEventSchema>;
