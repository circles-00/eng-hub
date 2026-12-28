import { z } from 'zod';

export const forgeNames = ['github', 'gitlab'] as const;

export const forgeNameSchema = z.enum(forgeNames);

export type ForgeName = z.infer<typeof forgeNameSchema>;

export const verdictSchema = z.enum(['comment', 'approve', 'request_changes']);

export type Verdict = z.infer<typeof verdictSchema>;
