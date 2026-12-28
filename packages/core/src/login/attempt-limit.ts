import type { Clock } from '../ports/clock';

const freeAttempts = 5;
const firstWaitMs = 30_000;
const longestWaitMs = 15 * 60_000;

/**
 * Slows down guessing. It counts all callers together: there is one user, and behind the
 * tailnet's proxy every request seems to come from the same address.
 */
export function createAttemptLimit(clock: Clock) {
  let failures = 0;
  let blockedUntil = 0;

  return {
    /**
     * Counts an attempt before its outcome is known, so that many at once can't slip through.
     * Returns the seconds to wait when it must not be made.
     */
    begin(): { allowed: true } | { allowed: false; waitSeconds: number } {
      const now = clock.now().getTime();
      if (now < blockedUntil) {
        return { allowed: false, waitSeconds: Math.ceil((blockedUntil - now) / 1000) };
      }
      failures += 1;
      if (failures >= freeAttempts) {
        blockedUntil = now + Math.min(firstWaitMs * 2 ** (failures - freeAttempts), longestWaitMs);
      }
      return { allowed: true };
    },
    succeed(): void {
      failures = 0;
      blockedUntil = 0;
    },
  };
}
