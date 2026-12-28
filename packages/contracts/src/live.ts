import { z } from 'zod';
import { agentEvents } from './agents';
import { aiReviewSchema, followUpThreadSchema } from './ai-reviews';
import { remarkSchema } from './reviews';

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

const aiReviewEventSchema = z.object({
  type: z.literal('ai_review'),
  changeId: z.string(),
  review: aiReviewSchema,
  /** Current remarks on the change when a review finishes, so findings appear at once. */
  remarks: z.array(remarkSchema).optional(),
});

const followUpEventSchema = z.object({
  type: z.literal('follow_up'),
  changeId: z.string(),
  thread: followUpThreadSchema,
});

export const liveEventSchema = z.discriminatedUnion('type', [
  machinesOnlineSchema,
  aiReviewEventSchema,
  followUpEventSchema,
  ...agentEvents,
]);

export type LiveEvent = z.infer<typeof liveEventSchema>;
