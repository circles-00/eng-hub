import { z } from 'zod';
import { reviewToolSchema } from './review-tools';
import type { RouteContract } from './route';

export const usageRefreshMinutesSchema = z.union([
  z.literal(0),
  z.literal(15),
  z.literal(30),
  z.literal(60),
]);

export type UsageRefreshMinutes = z.infer<typeof usageRefreshMinutesSchema>;

export const toolUsageQuotaSchema = z.object({
  label: z.string(),
  /** Percentage of quota consumed (0-100), or null when the tool only gives text/counts. */
  usedPercent: z.number().min(0).max(100).nullable(),
  remainingText: z.string().nullable(),
  resetsAt: z.string().nullable(),
});

export type ToolUsageQuota = z.infer<typeof toolUsageQuotaSchema>;

export const toolUsageActivitySchema = z.object({
  sessionsCount: z.number().int().nonnegative(),
  recentTokens: z.number().int().nonnegative().nullable(),
  lastUsedAt: z.string().nullable(),
});

export type ToolUsageActivity = z.infer<typeof toolUsageActivitySchema>;

export const toolUsageStatusSchema = z.enum([
  'ok',
  'warning',
  'limit_reached',
  'signed_out',
  /** The tool failed or did not answer. */
  'unavailable',
  /** It works, and does not tell how much is used. */
  'unknown',
]);

export type ToolUsageStatus = z.infer<typeof toolUsageStatusSchema>;

export const toolUsageItemSchema = z.object({
  id: z.string(),
  machineId: z.string(),
  device: z.string(),
  machineOnline: z.boolean().nullable(),
  tool: reviewToolSchema,
  installed: z.boolean(),
  path: z.string().nullable(),
  version: z.string().nullable(),
  signedIn: z.boolean().nullable(),
  status: toolUsageStatusSchema,
  plan: z.string().nullable(),
  summary: z.string(),
  quotas: z.array(toolUsageQuotaSchema),
  /** When the figures were true, if they are older than the look at them. */
  figuresFrom: z.string().nullable(),
  activity: toolUsageActivitySchema.nullable(),
  problem: z.string().nullable(),
  checkedAt: z.iso.datetime(),
});

export type ToolUsageItem = z.infer<typeof toolUsageItemSchema>;

export const toolUsageSettingsSchema = z.object({
  refreshMinutes: usageRefreshMinutesSchema,
});

export type ToolUsageSettings = z.infer<typeof toolUsageSettingsSchema>;

export const toolUsageResponseSchema = z.object({
  refreshMinutes: usageRefreshMinutesSchema,
  lastRefreshedAt: z.iso.datetime().nullable(),
  items: z.array(toolUsageItemSchema),
});

export type ToolUsageResponse = z.infer<typeof toolUsageResponseSchema>;

export const readToolUsageRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/tool-usage',
  response: toolUsageResponseSchema,
} as const satisfies RouteContract;

export const refreshToolUsageRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/tool-usage/refresh',
  body: z.object({
    machineId: z.string().min(1).optional(),
    tool: reviewToolSchema.optional(),
  }),
  response: toolUsageResponseSchema,
  slow: true,
} as const satisfies RouteContract;

export const saveToolUsageSettingsRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/tool-usage/settings',
  body: toolUsageSettingsSchema,
  response: toolUsageSettingsSchema,
} as const satisfies RouteContract;
