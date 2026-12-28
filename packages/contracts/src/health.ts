import { z } from 'zod';
import type { RouteContract } from './route';

const healthSchema = z.object({ status: z.literal('ok') });

export type Health = z.infer<typeof healthSchema>;

export const healthRoute = {
  method: 'GET',
  path: '/api/health',
  response: healthSchema,
} as const satisfies RouteContract;
