import {
  type ApiError,
  apiErrorSchema,
  type RouteBody,
  type RouteContract,
  type RouteParams,
  type RouteQuery,
  type RouteResponse,
} from '@eng/contracts';

const usualTimeoutMs = 10_000;
const slowTimeoutMs = 60_000;

type Problem =
  { reason: 'unreachable' | 'unexpected' } | { reason: 'refused'; error: ApiError['error'] };

const messages = {
  unreachable: "The hub didn't answer. Try again once it is back.",
  unexpected: 'The hub answered in a way this page does not understand. Reload the page.',
};

/** Why a call failed. The message is for the user. */
export class HubError extends Error {
  readonly reason: Problem['reason'];
  readonly code: ApiError['error']['code'] | undefined;

  constructor(problem: Problem) {
    super(problem.reason === 'refused' ? problem.error.message : messages[problem.reason]);
    this.reason = problem.reason;
    this.code = problem.reason === 'refused' ? problem.error.code : undefined;
  }
}

/** What a route needs to be called: only the parts its contract has. */
export type RouteInput<Route extends RouteContract> = OnlyKnown<{
  params: keyof RouteParams<Route> extends never ? undefined : RouteParams<Route>;
  query: RouteQuery<Route>;
  body: RouteBody<Route>;
}>;

type OnlyKnown<Parts> = {
  [Name in keyof Parts as Parts[Name] extends undefined ? never : Name]: Parts[Name];
};

/** Returns the checked answer, or throws a `HubError`. */
export async function callHub<Route extends RouteContract>(
  route: Route,
  input: RouteInput<Route>,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<RouteResponse<Route>> {
  const timeout = AbortSignal.timeout(timeoutMs ?? (route.slow ? slowTimeoutMs : usualTimeoutMs));
  const { params, query, body }: LooseInput = input;
  let response: Response;
  let answer: unknown;
  try {
    response = await fetch(addressOf(route.path, params, query), {
      method: route.method,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    answer = parseJson(await response.text());
  } catch {
    throw new HubError({ reason: 'unreachable' });
  }

  if (!response.ok) {
    const refusal = apiErrorSchema.safeParse(answer);
    // The hub always explains a failure. Without that, a proxy answered in its place.
    throw new HubError(
      refusal.success
        ? { reason: 'refused', error: refusal.data.error }
        : { reason: 'unreachable' },
    );
  }

  const parsed = route.response.safeParse(answer);
  if (!parsed.success) throw new HubError({ reason: 'unexpected' });
  // `safeParse` returns this type, but TypeScript can't work that out for a generic route.
  return parsed.data as RouteResponse<Route>;
}

interface LooseInput {
  params?: Record<string, string>;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
}

export function addressOf(path: string, params: LooseInput['params'], query?: LooseInput['query']) {
  const address = path.replaceAll(/:(\w+)/g, (_, name) => encodeURIComponent(params?.[name] ?? ''));
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined) search.set(name, String(value));
  }
  return search.size > 0 ? `${address}?${search}` : address;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
