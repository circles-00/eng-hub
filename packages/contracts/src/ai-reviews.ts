import { z } from 'zod';
import { verdictSchema } from './forges';
import { placeSchema } from './places';
import { reviewerSchema } from './review-tools';
import type { RouteContract } from './route';

export const requirementStatusSchema = z.enum(['met', 'partly_met', 'missing', 'not_verifiable']);

export type RequirementStatus = z.infer<typeof requirementStatusSchema>;

export const ticketRequirementSchema = z.object({
  requirement: z.string(),
  status: requirementStatusSchema,
  note: z.string(),
});

export type TicketRequirement = z.infer<typeof ticketRequirementSchema>;

export const ticketCoverageSchema = z.object({
  ticketKey: z.string(),
  ticketTitle: z.string(),
  requirements: z.array(ticketRequirementSchema),
});

export type TicketCoverage = z.infer<typeof ticketCoverageSchema>;

export const aiReviewStateSchema = z.enum([
  'running',
  'finished',
  'failed',
  'cancelled',
  'interrupted',
]);

export type AiReviewState = z.infer<typeof aiReviewStateSchema>;

export const aiReviewStepSchema = z.object({
  at: z.iso.datetime(),
  text: z.string(),
});

export type AiReviewStep = z.infer<typeof aiReviewStepSchema>;

export const aiReviewSummarySchema = z.object({
  state: aiReviewStateSchema,
  findings: z.number(),
  verdict: verdictSchema.nullable(),
});

export type AiReviewSummary = z.infer<typeof aiReviewSummarySchema>;

export const aiReviewSchema = reviewerSchema.extend({
  id: z.string(),
  changeId: z.string(),
  commit: z.string(),
  machineId: z.string(),
  machineName: z.string(),
  state: aiReviewStateSchema,
  steps: z.array(aiReviewStepSchema),
  /** Current step while running. */
  progress: z.string().nullable(),
  summary: z.string().nullable(),
  verdict: verdictSchema.nullable(),
  ticketCoverage: ticketCoverageSchema.nullable(),
  /** The key of the linked ticket when it could not be read, so nothing is said about it. */
  unreadTicket: z.string().nullable(),
  findingsAdded: z.number(),
  /** Findings left out because the user previously dismissed them on unchanged code. */
  findingsSuppressed: z.number(),
  /** Findings of an earlier review that this one made again. */
  findingsKnown: z.number(),
  /** Files of the workspace's rules and skills that this tool can't open. */
  notGiven: z.array(z.string()),
  /** Parts of the answer that could not be read. */
  unreadable: z.number(),
  /** Whether follow-up questions can be asked against this review. */
  canFollowUp: z.boolean(),
  problem: z.string().nullable(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});

export type AiReview = z.infer<typeof aiReviewSchema>;

export const followUpMessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  at: z.iso.datetime(),
});

export type FollowUpMessage = z.infer<typeof followUpMessageSchema>;

export const followUpThreadSchema = z.object({
  id: z.string(),
  changeId: z.string(),
  reviewId: z.string(),
  /** The finding this thread is about, or null when about selected lines. */
  remarkId: z.string().nullable(),
  place: placeSchema,
  state: z.enum(['idle', 'answering', 'failed']),
  /** Partial text while an answer is streaming in. */
  streaming: z.string().nullable(),
  problem: z.string().nullable(),
  messages: z.array(followUpMessageSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type FollowUpThread = z.infer<typeof followUpThreadSchema>;

const startAiReviewSchema = reviewerSchema.extend({
  machineId: z.string().min(1, 'Choose a machine first.'),
});

export type StartAiReview = z.infer<typeof startAiReviewSchema>;

export const startAiReviewRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/changes/:changeId/ai-reviews',
  body: startAiReviewSchema,
  response: aiReviewSchema,
} as const satisfies RouteContract;

export const cancelAiReviewRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/changes/:changeId/ai-reviews/:reviewId/cancel',
  response: aiReviewSchema,
} as const satisfies RouteContract;

export const startBatchAiReviewsRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/ai-reviews/batch',
  body: startAiReviewSchema.extend({
    changeIds: z.array(z.string().min(1)).min(1).max(100),
  }),
  response: z.object({
    started: z.array(aiReviewSchema),
    skipped: z.array(z.object({ changeId: z.string(), reason: z.string() })),
  }),
} as const satisfies RouteContract;

const questionSchema = z
  .string()
  .max(20_000, 'This question is too long.')
  .refine((text) => text.trim() !== '', 'Write a question first.');

export const askFollowUpRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/changes/:changeId/follow-ups',
  body: z.object({
    reviewId: z.string().min(1),
    threadId: z.string().min(1).optional(),
    remarkId: z.string().min(1).nullable().optional(),
    place: placeSchema.optional(),
    question: questionSchema,
  }),
  response: followUpThreadSchema,
} as const satisfies RouteContract;

export const cancelFollowUpRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/changes/:changeId/follow-ups/:threadId/cancel',
  response: followUpThreadSchema,
} as const satisfies RouteContract;
