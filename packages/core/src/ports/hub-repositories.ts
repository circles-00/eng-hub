import type { Workspace } from '@eng/contracts';

// Everything here is kept in the hub's own database. Times are ISO 8601 in UTC.

export interface WorkspaceRepository {
  /** In the order they were created. */
  list(): Workspace[];
  find(id: string): Workspace | undefined;
  add(workspace: Workspace): void;
  update(workspace: Workspace): void;
}

/** The hub has one user, so this holds one password. */
export interface PasswordRepository {
  read(): string | undefined;
  /** Returns false, and changes nothing, when there is one already. */
  saveFirst(hash: string): boolean;
  replace(hash: string): void;
}

export interface StoredSession {
  id: string;
  /** The token itself is only in the browser. */
  tokenHash: string;
  device: string;
  signedInAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface SessionRepository {
  /** Most recently seen first. */
  list(): StoredSession[];
  findByTokenHash(tokenHash: string): StoredSession | undefined;
  add(session: StoredSession): void;
  markSeen(id: string, at: string): void;
  /** Returns whether there was one. */
  remove(id: string): boolean;
  removeExpired(now: string): void;
}

export interface StoredPasskey {
  id: string;
  name: string;
  host: string;
  publicKey: Uint8Array<ArrayBuffer>;
  /** Goes up with each use on devices that count, which exposes a copied passkey. */
  counter: number;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface PasskeyRepository {
  /** In the order they were created. */
  list(): StoredPasskey[];
  find(id: string): StoredPasskey | undefined;
  add(passkey: StoredPasskey): void;
  markUsed(id: string, use: { counter: number; at: string }): void;
  /** Returns whether there was one. */
  remove(id: string): boolean;
}
