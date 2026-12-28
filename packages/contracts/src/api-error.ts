import { z } from 'zod';

/** The body of every failed `/api` response. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum([
      'invalid',
      'signed_out',
      'forbidden',
      'not_found',
      'conflict',
      'too_many_attempts',
      /** GitHub, GitLab, Jira or a machine did not do its part. */
      'unavailable',
      'internal',
    ]),
    message: z.string(),
  }),
});

export type ApiError = z.infer<typeof apiErrorSchema>;
