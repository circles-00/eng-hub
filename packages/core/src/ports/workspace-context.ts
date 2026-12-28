import type { AuditAction, AuditPage, Connection } from '@eng/contracts';
import type { ReviewStores } from './records';

export type StoredConnection = Pick<Connection, 'id' | 'service' | 'label' | 'address'>;

export interface ConnectionRepository {
  /** In the order they were added. */
  list(): StoredConnection[];
  find(id: string): StoredConnection | undefined;
  add(connection: StoredConnection): void;
  remove(id: string): void;
}

export type SecretReading =
  | { ok: true; secret: string }
  /** `unreadable`: it was encrypted with another key, or for another workspace, or was altered. */
  | { ok: false; reason: 'missing' | 'unreadable' };

export interface SecretStore {
  save(id: string, secret: string): void;
  read(id: string): SecretReading;
  remove(id: string): void;
}

export interface AuditLog {
  record(action: AuditAction, subject: string): void;
  /** Newest first, starting after the entry with ID `before`. */
  page(options: { before?: string | undefined; size: number }): AuditPage;
}

/** All that code working for one workspace can reach. It holds nothing of any other workspace. */
export interface WorkspaceContext extends ReviewStores {
  readonly connections: ConnectionRepository;
  readonly secrets: SecretStore;
  readonly audit: AuditLog;
  /** Either everything `work` changes is kept or, when it throws, nothing. */
  atomically<Value>(work: () => Value): Value;
}

export interface WorkspaceContexts {
  /** Creates the workspace's storage on first use. */
  open(workspaceId: string): WorkspaceContext;
}
