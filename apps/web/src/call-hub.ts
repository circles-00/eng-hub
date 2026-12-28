import { type ApiError, apiErrorSchema, type RouteContract } from '@eng/contracts';
import type { z } from 'zod';

const timeoutMs = 10_000;

export type HubResult<Value> =
  | { ok: true; value: Value }
  | { ok: false; reason: 'unreachable' | 'unexpected' }
  | { ok: false; reason: 'refused'; error: ApiError['error'] };

export async function callHub<Body extends z.ZodType>(
  route: RouteContract<Body>,
  signal: AbortSignal,
): Promise<HubResult<z.output<Body>>> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(route.path, {
      method: route.method,
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    });
    body = parseJson(await response.text());
  } catch {
    return { ok: false, reason: 'unreachable' };
  }

  if (!response.ok) {
    const refusal = apiErrorSchema.safeParse(body);
    // The hub always explains a failure. Without that, a proxy answered in its place.
    return refusal.success
      ? { ok: false, reason: 'refused', error: refusal.data.error }
      : { ok: false, reason: 'unreachable' };
  }

  const parsed = route.response.safeParse(body);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'unexpected' };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
