import type { ApiError } from '@eng/contracts';

/** Why something the user asked for was not done, in words for the user. */
export type Problem = ApiError['error'];

export type Result<Value> = { ok: true; value: Value } | { ok: false; problem: Problem };

export function done<Value>(value: Value): Result<Value> {
  return { ok: true, value };
}

export function refused(code: Problem['code'], message: string): { ok: false; problem: Problem } {
  return { ok: false, problem: { code, message } };
}
