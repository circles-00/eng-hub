import { z } from 'zod';

/**
 * What the user is told while the app is open, of all workspaces, over a WebSocket. The hub decides
 * by the same rules as for push, and tells nothing that a page is showing already.
 */
export const noticesPath = '/api/notices';

export const noticeSchema = z.object({
  /** Also in the push of the same news, so that a page shows it once. */
  id: z.string(),
  workspaceId: z.string(),
  kind: z.enum(['agent_needs_you', 'agent_finished', 'agent_failed', 'review_finished']),
  title: z.string(),
  body: z.string(),
  /** Where it opens, in its own workspace. */
  url: z.string().startsWith('/w/'),
  /** What it is about. A newer one takes the place of the one before. */
  tag: z.string(),
  agentId: z.string().optional(),
  questionId: z.string().optional(),
  /** `answer:` and the key of an option of the question. */
  actions: z.array(z.object({ action: z.string(), title: z.string() })).optional(),
});

export type Notice = z.infer<typeof noticeSchema>;

export const noticeEventSchema = z.discriminatedUnion('type', [
  /** `isNews` is false for what waited already when the page connected. */
  z.object({ type: z.literal('notice'), notice: noticeSchema, isNews: z.boolean() }),
  /** All that waits for an answer now, by tag. Any other notice that asked for one is over. */
  z.object({ type: z.literal('waiting'), tags: z.array(z.string()) }),
]);

export type NoticeEvent = z.infer<typeof noticeEventSchema>;

/** What a page tells the hub: the address that the user sees, or null while it is hidden. */
export const showingSchema = z.object({ path: z.string().max(2_000).nullable() });
