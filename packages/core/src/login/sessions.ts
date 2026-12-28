import { createHash, randomBytes } from 'node:crypto';
import type { Session } from '@eng/contracts';
import { newId } from '../new-id';
import type { Clock } from '../ports/clock';
import type { SessionRepository, StoredSession } from '../ports/hub-repositories';
import { done, type Result, refused } from '../result';

export const sessionLengthMs = 30 * 24 * 60 * 60_000;
const seenEveryMs = 60_000;

interface Stores {
  sessions: SessionRepository;
  clock: Clock;
}

/** Returns the token for the browser. The hub keeps only its hash. */
export function startSession({ sessions, clock }: Stores, device: string): string {
  const now = clock.now();
  const token = randomBytes(32).toString('base64url');
  sessions.removeExpired(now.toISOString());
  sessions.add({
    id: newId(),
    tokenHash: hashOf(token),
    device,
    signedInAt: now.toISOString(),
    lastSeenAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + sessionLengthMs).toISOString(),
  });
  return token;
}

export function findSession(
  { sessions, clock }: Stores,
  token: string | undefined,
): StoredSession | undefined {
  if (!token) return undefined;
  const session = sessions.findByTokenHash(hashOf(token));
  const now = clock.now();
  if (!session || session.expiresAt <= now.toISOString()) return undefined;
  // Not on every request, to spare the disk.
  if (now.getTime() - Date.parse(session.lastSeenAt) >= seenEveryMs) {
    sessions.markSeen(session.id, now.toISOString());
  }
  return session;
}

export function listSessions({ sessions, clock }: Stores, currentId: string): Session[] {
  const now = clock.now().toISOString();
  return sessions
    .list()
    .filter(({ expiresAt }) => expiresAt > now)
    .map(({ id, device, signedInAt, lastSeenAt }) => ({
      id,
      device,
      signedInAt,
      lastSeenAt,
      current: id === currentId,
    }));
}

export function revokeSession(sessions: SessionRepository, id: string): Result<{ done: true }> {
  return sessions.remove(id)
    ? done({ done: true })
    : refused('not_found', 'This session has already ended.');
}

/** Ends every session, or every one except `keptId`. */
export function endSessions(sessions: SessionRepository, keptId?: string): void {
  for (const { id } of sessions.list()) if (id !== keptId) sessions.remove(id);
}

function hashOf(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
