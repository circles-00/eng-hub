import type { ForgeProblem, ForgeResult } from '@eng/core';
import { z } from 'zod';
import { failed, type Http, shorten } from '../http';

const errorSchema = z.object({
  message: z.string(),
  type: z.string().optional(),
  path: z.array(z.union([z.string(), z.number()])).optional(),
});

export type GraphqlError = z.infer<typeof errorSchema>;

/**
 * Asks GitHub's GraphQL API. A refused part of an answer comes back as null in the data with an
 * error beside it, so callers get both.
 */
export async function askGithub<Schema extends z.ZodType>(
  http: Http,
  data: Schema,
  query: string,
  variables: Record<string, unknown>,
): Promise<ForgeResult<{ data: z.output<Schema>; errors: GraphqlError[] }>> {
  const answer = await http.read(
    z.object({ data: z.unknown().optional(), errors: z.array(errorSchema).optional() }),
    { method: 'POST', path: '/graphql', json: { query, variables } },
  );
  if (!answer.ok) return answer;
  const { value, headers } = answer.value;
  const errors = value.errors ?? [];
  const isLimited = errors.some(
    ({ type, message }) => type === 'RATE_LIMITED' || /rate limit/i.test(message),
  );
  if (isLimited) return { ok: false, problem: http.rateLimited(headers) };

  const parsed = data.safeParse(value.data);
  if (parsed.success) return { ok: true, value: { data: parsed.data, errors } };
  const [error] = errors;
  if (error) return { ok: false, problem: problemOf(http, error) };
  const where = parsed.error.issues[0]?.path.join('.') || 'the answer';
  return failed('unexpected', `${http.service} sent something the hub does not know (${where}).`);
}

export function problemOf(http: Http, { type, message }: GraphqlError): ForgeProblem {
  const detail = shorten(message);
  if (type === 'NOT_FOUND') {
    return {
      kind: 'not_found',
      message: `${http.service} found nothing here, or the token may not see it.`,
    };
  }
  if (type === 'FORBIDDEN' || type === 'INSUFFICIENT_SCOPES') {
    return {
      kind: 'not_allowed',
      message: `${http.service} does not allow this with the saved token: ${detail}`,
    };
  }
  // Errors without a type are GitHub's own failures. The request may have been carried out.
  if (!type) return { kind: 'unreachable', message: `${http.service} had a problem: ${detail}` };
  return { kind: 'refused', message: `${http.service} refused this: ${detail}` };
}
