import type { ForgeProblem, ForgeResult } from '@eng/core';
import type { z } from 'zod';

const timeoutMs = 25_000;
const mostRedirects = 3;

export interface HttpOptions {
  /** Without a slash at the end. */
  baseUrl: string;
  /** What to call the service in messages. */
  service: string;
  headers: Record<string, string>;
}

export interface HttpRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  query?: Record<string, string>;
  json?: unknown;
  accept?: string;
}

export interface HttpAnswer {
  headers: Headers;
  text: string;
}

export type Http = ReturnType<typeof createHttp>;

/** Sends requests to one forge and turns every way they can fail into a problem. */
export function createHttp({ baseUrl, service, headers }: HttpOptions) {
  async function send(request: HttpRequest): Promise<ForgeResult<HttpAnswer>> {
    const { method = 'GET', path, query, json, accept = 'application/json' } = request;
    let url = new URL(`${baseUrl}${path}`);
    for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);

    try {
      for (let hop = 0; hop <= mostRedirects; hop += 1) {
        const response = await fetch(url, {
          method,
          headers: {
            ...headers,
            Accept: accept,
            ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          ...(json === undefined ? {} : { body: JSON.stringify(json) }),
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await response.text();
        if (response.ok) return { ok: true, value: { headers: response.headers, text } };
        const target = response.headers.get('location');
        if (method !== 'GET' || response.status < 300 || response.status >= 400 || !target) {
          return { ok: false, problem: problemFrom(response, text) };
        }
        const next = new URL(target, url);
        // The token goes along, so never to another address than the one it is for.
        if (next.origin !== url.origin) break;
        url = next;
      }
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      // The error itself may name the address with its query, so it stays out of the message.
      return failed('unreachable', `${service} did not answer.`);
    }
    return failed('unexpected', `${service} redirected the hub to another address.`);
  }

  function problemFrom(response: Response, text: string): ForgeProblem {
    const { status, headers: answer } = response;
    const detail = messageIn(text);
    const isLimited =
      status === 429 ||
      (status === 403 &&
        (answer.get('x-ratelimit-remaining') === '0' ||
          answer.has('retry-after') ||
          /rate limit/i.test(detail)));
    if (isLimited) return rateLimited(answer);
    if (status === 401) {
      return {
        kind: 'token_refused',
        message: `${service} refused the token. It may have expired. Replace it in Settings.`,
      };
    }
    if (status === 403) {
      return problem('not_allowed', 'does not allow this with the saved token', detail);
    }
    if (status === 404) {
      return problem('not_found', 'found nothing here, or the token may not see it', '');
    }
    if (status >= 500) return problem('unreachable', `has a problem (status ${status})`, '');
    if (status >= 400) return problem('refused', 'refused this', detail);
    return problem('unexpected', `gave an answer the hub does not know (status ${status})`, '');
  }

  function problem(kind: ForgeProblem['kind'], what: string, detail: string): ForgeProblem {
    return { kind, message: `${service} ${what}${detail ? `: ${detail}` : '.'}` };
  }

  function rateLimited(answer: Headers): ForgeProblem {
    const seconds = Number(answer.get('retry-after') ?? Number.NaN);
    const reset = Number(answer.get('x-ratelimit-reset') ?? Number.NaN);
    const isSpent = answer.get('x-ratelimit-remaining') === '0';
    let retryAt = Date.now() + 60_000;
    if (Number.isFinite(seconds)) retryAt = Date.now() + seconds * 1_000;
    else if (isSpent && Number.isFinite(reset)) retryAt = reset * 1_000;
    return {
      kind: 'rate_limited',
      message: `${service} asked the hub to slow down.`,
      retryAt: new Date(retryAt).toISOString(),
    };
  }

  return {
    service,
    baseUrl,
    send,
    rateLimited,

    async read<Schema extends z.ZodType>(
      schema: Schema,
      request: HttpRequest,
    ): Promise<ForgeResult<{ value: z.output<Schema>; headers: Headers }>> {
      const answer = await send(request);
      if (!answer.ok) return answer;
      const parsed = schema.safeParse(parseJson(answer.value.text));
      if (!parsed.success) {
        const where = parsed.error.issues[0]?.path.join('.') || 'the answer';
        return failed('unexpected', `${service} sent something the hub does not know (${where}).`);
      }
      return { ok: true, value: { value: parsed.data, headers: answer.value.headers } };
    },
  };
}

export function failed(kind: ForgeProblem['kind'], message: string) {
  return { ok: false, problem: { kind, message } } as const;
}

/** Whether the forge certainly did nothing. Otherwise the request may have been carried out. */
export function isDefinite({ kind }: ForgeProblem): boolean {
  return kind !== 'unreachable' && kind !== 'unexpected';
}

export function shorten(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Both forges send `message`, GitLab sometimes as an object, and `error` for some failures. */
function messageIn(text: string): string {
  const body = parseJson(text);
  if (typeof body !== 'object' || body === null) return '';
  const message = 'message' in body ? body.message : 'error' in body ? body.error : undefined;
  if (message === undefined) return '';
  return shorten(typeof message === 'string' ? message : JSON.stringify(message));
}
