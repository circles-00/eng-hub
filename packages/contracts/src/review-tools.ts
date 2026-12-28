import { z } from 'zod';
import type { RouteContract } from './route';

/** The coding tools that could review. Not every one of them can be held to a review's limits. */
export const reviewToolSchema = z.enum([
  'claude',
  'codex',
  'agy',
  'gemini',
  'opencode',
  'cursor',
  'pi',
]);

export type ReviewTool = z.infer<typeof reviewToolSchema>;

export const reviewToolNames: Readonly<Record<ReviewTool, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  agy: 'Antigravity',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  pi: 'Pi',
};

/** Becomes an argument of the tool, so it never starts with a dash. */
export const modelSchema = z
  .string()
  .trim()
  .max(200, 'This is too long to be a model.')
  .regex(/^[A-Za-z0-9][\w./:@+=,[\]-]*$/, 'This is not the name of a model.');

const effortSchema = z.string().regex(/^[a-z]{1,20}$/, 'This is not an effort.');

/** Null leaves it to the tool. */
const modelChoiceSchema = z.object({
  model: modelSchema.nullable(),
  effort: effortSchema.nullable(),
});

export type ModelChoice = z.infer<typeof modelChoiceSchema>;

/** Which tool makes a review, and with what. */
export const reviewerSchema = modelChoiceSchema.extend({ tool: reviewToolSchema });

export type Reviewer = z.infer<typeof reviewerSchema>;

export const reviewSettingsSchema = z.object({
  tool: reviewToolSchema,
  /** The default model of each tool. Those that are missing leave it to the tool. */
  choices: z.partialRecord(reviewToolSchema, modelChoiceSchema),
});

export type ReviewSettings = z.infer<typeof reviewSettingsSchema>;

const foundToolSchema = z.object({
  tool: reviewToolSchema,
  /** Where it is on the machine. Null when it is not installed. */
  path: z.string().nullable(),
  version: z.string().nullable(),
  /** Null when that can't be told without reading its sign-in. */
  signedIn: z.boolean().nullable(),
  /** Whether it can be chosen for a review there. */
  canReview: z.boolean(),
  /** Why it can't be chosen, or what to do before it works. */
  problem: z.string().nullable(),
});

export type FoundTool = z.infer<typeof foundToolSchema>;

export const machineToolsSchema = z.object({
  at: z.iso.datetime(),
  found: z.array(foundToolSchema),
});

export type MachineTools = z.infer<typeof machineToolsSchema>;

const reviewModelSchema = z.object({
  id: modelSchema,
  name: z.string(),
  /** From least to most. Empty when the tool has none for this model. */
  efforts: z.array(effortSchema),
});

export type ReviewModel = z.infer<typeof reviewModelSchema>;

export const readReviewSettingsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/review-settings',
  response: reviewSettingsSchema,
} as const satisfies RouteContract;

export const saveReviewSettingsRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/review-settings',
  body: reviewSettingsSchema,
  response: reviewSettingsSchema,
} as const satisfies RouteContract;

/** Looks which tools a machine has. */
export const findReviewToolsRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/machines/:machineId/review-tools',
  response: machineToolsSchema,
  slow: true,
} as const satisfies RouteContract;

/** The models that a tool lists itself, as it is signed in on that machine. */
export const listReviewModelsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/machines/:machineId/review-tools/:tool/models',
  response: z.object({ models: z.array(reviewModelSchema) }),
  slow: true,
} as const satisfies RouteContract;
