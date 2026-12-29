import { z } from 'zod';
import { doneSchema } from './done';
import type { RouteContract } from './route';

export const mostChoices = 4;

/** What an agent or a terminal asks the user through the hub's tools. Its words are a model's. */
export const userQuestionSchema = z.object({
  id: z.string(),
  /** The name of the terminal, or of the agent. */
  askedBy: z.string(),
  /** Null for a terminal of the user. */
  agentId: z.string().nullable(),
  text: z.string(),
  /** Empty when the user is to answer in their own words. */
  choices: z.array(z.string()),
  askedAt: z.iso.datetime(),
  /** False once whoever asked went on. The answer is kept for when they come back for it. */
  isWaitedFor: z.boolean(),
});

export type UserQuestion = z.infer<typeof userQuestionSchema>;

/** Those that wait for an answer, oldest first. */
export const listUserQuestionsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/questions',
  response: z.object({ questions: z.array(userQuestionSchema) }),
} as const satisfies RouteContract;

export const answerUserQuestionRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/questions/:userQuestionId/answer',
  body: z.object({
    /** One of the choices, or the user's own words. */
    answer: z.string().trim().min(1, 'Write an answer.').max(10_000, 'This answer is too long.'),
  }),
  response: doneSchema,
} as const satisfies RouteContract;

export const dismissUserQuestionRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/questions/:userQuestionId/dismiss',
  response: doneSchema,
} as const satisfies RouteContract;
