import type { Clock } from '@eng/core';

export const challengeLifeMs = 5 * 60_000;
const mostAtOnce = 100;

/** Remembers the challenges given out for passkeys. Each works once, for what it was made for. */
export function createChallenges(clock: Clock) {
  const open = new Map<string, { purpose: string; expiresAt: number }>();

  return {
    issue(challenge: string, purpose: string): void {
      // Anyone can ask for one before signing in, so the oldest makes room.
      const [oldest] = open.keys();
      if (oldest !== undefined && open.size >= mostAtOnce) open.delete(oldest);
      open.set(challenge, { purpose, expiresAt: clock.now().getTime() + challengeLifeMs });
    },
    use(challenge: string, purpose: string): boolean {
      const issued = open.get(challenge);
      if (issued?.purpose !== purpose) return false;
      open.delete(challenge);
      return clock.now().getTime() < issued.expiresAt;
    },
  };
}
