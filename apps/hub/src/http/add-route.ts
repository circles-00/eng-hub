import type {
  ApiError,
  RouteBody,
  RouteContract,
  RouteParams,
  RouteQuery,
  RouteResponse,
} from '@eng/contracts';
import { type Problem, type Result, refused } from '@eng/core';
import { isDatabaseLocked, isDiskFull } from '@eng/db';
import type { Context, Hono } from 'hono';
import type { z } from 'zod';
import type { HubEnv } from './hub-env';

const statusOf = {
  invalid: 400,
  signed_out: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  too_many_attempts: 429,
  unavailable: 502,
  internal: 500,
} as const satisfies Record<Problem['code'], number>;

export interface RouteRequest<Route extends RouteContract> {
  params: RouteParams<Route>;
  query: RouteQuery<Route>;
  body: RouteBody<Route>;
}

export type Answer<Route extends RouteContract> =
  Result<RouteResponse<Route>> | Promise<Result<RouteResponse<Route>>>;

/** Serves an endpoint as its contract describes it. The handler only sees checked input. */
export function addRoute<Route extends RouteContract>(
  app: Hono<HubEnv>,
  route: Route,
  handle: (request: RouteRequest<Route>, c: Context<HubEnv>) => Answer<Route>,
): void {
  app.on(route.method, route.path, async (c) => {
    const query = check(route.query, c.req.query());
    if (!query.ok) return refuse(c, query.problem);
    const sent = route.body && parseJson(await c.req.text());
    if (route.body && sent === undefined) {
      return refuse(c, refused('invalid', 'This came without its data. Try again.').problem);
    }
    const body = check(route.body, sent);
    if (!body.ok) return refuse(c, body.problem);

    const request = { params: c.req.param(), query: query.value, body: body.value };
    // The contract's own schemas and path produced these values.
    const answer = await orSayWhyNotSaved(async () => handle(request as RouteRequest<Route>, c));
    // Parsing drops anything the contract doesn't name, so it can't leak out by accident.
    return answer.ok ? c.json(route.response.parse(answer.value)) : refuse(c, answer.problem);
  });
}

/** Says so when the hub can't write its data, for a reason that the user can do something about. */
export async function orSayWhyNotSaved<Value>(
  work: () => Promise<Result<Value>>,
): Promise<Result<Value>> {
  try {
    return await work();
  } catch (error) {
    const problem = whyNotSaved(error);
    if (!problem) throw error;
    return { ok: false, problem };
  }
}

export function whyNotSaved(error: unknown): Problem | undefined {
  if (isDatabaseLocked(error)) {
    return {
      code: 'unavailable',
      message:
        "Another program is using the hub's data, so this can't be saved now. Close it there, or try again in a moment.",
    };
  }
  if (isDiskFull(error)) {
    return {
      code: 'unavailable',
      message:
        "The disk of the hub's computer is full, so nothing was saved. Make room there, then try again.",
    };
  }
  return undefined;
}

export function refuse(c: Context, problem: Problem): Response {
  return c.json<ApiError>({ error: problem }, statusOf[problem.code]);
}

function check(schema: z.ZodType | undefined, input: unknown): Result<unknown> {
  if (!schema) return { ok: true, value: undefined };
  const parsed = schema.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  // Only what is wrong and where. The value itself may be a password or a token.
  const [issue] = parsed.error.issues;
  const field = issue?.path.join('.');
  const message = issue?.message ?? 'Not what this address expects.';
  return refused('invalid', field ? `${field}: ${message}` : message);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
