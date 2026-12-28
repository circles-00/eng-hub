import type { z } from 'zod';

/** One hub endpoint. Hub and web app both take its types and its checks from here. */
export interface RouteContract<Response extends z.ZodType = z.ZodType> {
  readonly method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Parameters are written as `:name` and take up a whole segment. */
  readonly path: `/api/${string}`;
  readonly query?: z.ZodType<Record<string, string | number | undefined>>;
  readonly body?: z.ZodType;
  readonly response: Response;
  /** It waits for another machine, so the browser gives it more time. */
  readonly slow?: true;
}

type ParamNames<Path extends string> = Path extends `${infer Segment}/${infer Rest}`
  ? ParamNames<Segment> | ParamNames<Rest>
  : Path extends `:${infer Name}`
    ? Name
    : never;

export type RouteParams<Route extends RouteContract> = Record<ParamNames<Route['path']>, string>;

export type RouteQuery<Route extends RouteContract> = Route extends { query: infer Query }
  ? z.output<Query>
  : undefined;

export type RouteBody<Route extends RouteContract> = Route extends { body: infer Body }
  ? z.output<Body>
  : undefined;

export type RouteResponse<Route extends RouteContract> = z.output<Route['response']>;
