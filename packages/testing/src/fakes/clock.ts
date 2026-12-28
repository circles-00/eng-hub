import type { Clock } from '@eng/core';

/** Stands still until told to move. */
export function createFakeClock(start = '2026-01-05T09:00:00.000Z') {
  let now = Date.parse(start);
  return {
    now: () => new Date(now),
    advance(ms: number) {
      now += ms;
    },
  } satisfies Clock & { advance(ms: number): void };
}
