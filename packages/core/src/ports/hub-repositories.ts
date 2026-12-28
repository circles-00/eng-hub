import type { Workspace } from '@eng/contracts';
import type { Records } from './records';

// Everything here is kept in the hub's own database. Times are ISO 8601 in UTC.

/** Whether it is damaged shows only when its own database is opened. */
export type StoredWorkspace = Omit<Workspace, 'damaged'>;

export interface WorkspaceRepository {
  /** In the order they were created. */
  list(): StoredWorkspace[];
  find(id: string): StoredWorkspace | undefined;
  add(workspace: StoredWorkspace): void;
  update(workspace: StoredWorkspace): void;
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

/** Everything that decides who is signed in. */
export interface LoginStore {
  readonly passwords: PasswordRepository;
  readonly sessions: SessionRepository;
  readonly passkeys: PasskeyRepository;
  /**
   * Nothing else, not even another process, changes the store between the first and last step of
   * `work`. When it throws, nothing is kept.
   */
  atomically<Value>(work: () => Value): Value;
}

/** Points to the single running timer across all workspaces. Holds no workspace data. */
export interface RunningTimerPointer {
  workspaceId: string;
  entryId: string;
}

/** A timer that was stopped while its workspace couldn't be opened. The ID is that of its entry. */
export interface OwedStop {
  id: string;
  workspaceId: string;
  endedAt: string;
}

export interface RunningTimerRepository {
  read(): RunningTimerPointer | undefined;
  set(pointer: RunningTimerPointer): void;
  clear(): void;
  readonly owedStops: Records<OwedStop>;
}
