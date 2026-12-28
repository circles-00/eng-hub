import type { z } from 'zod';

/** One hub endpoint. The hub answers with this shape and the web app checks that it did. */
export interface RouteContract<Body extends z.ZodType = z.ZodType> {
  readonly method: 'GET';
  readonly path: `/api/${string}`;
  readonly response: Body;
}
