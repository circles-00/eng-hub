import type { AuditAction, AuditPage, Connection, ConnectionCheck } from '@eng/contracts';
import type {
  DayStores,
  Records,
  ReviewStores,
  StoredAgent,
  StoredAgentSettings,
  StoredCalendar,
  StoredCalendarEvent,
  StoredItem,
  StoredMachine,
  StoredMcpConnection,
  StoredProjectItem,
  StoredPrompt,
  StoredToolUsageRecord,
  StoredUserQuestion,
} from './records';

export type StoredConnection = Omit<Connection, 'status'>;

export interface ConnectionRepository {
  /** In the order they were added. */
  list(): StoredConnection[];
  find(id: string): StoredConnection | undefined;
  add(connection: StoredConnection): void;
  /** Null when it has a token that was not checked yet. */
  saveCheck(id: string, check: ConnectionCheck | null): void;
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
export interface WorkspaceContext extends ReviewStores, DayStores {
  readonly id: string;
  readonly connections: ConnectionRepository;
  readonly machines: Records<StoredMachine>;
  readonly agents: Records<StoredAgent>;
  readonly prompts: Records<StoredPrompt>;
  /** Its own rules, skills and agent profiles. */
  readonly library: Records<StoredItem>;
  /** IDs of the items of the shared library that it uses. */
  readonly sharedItemsOn: Records<{ id: string }>;
  /** Only what projects change. All else they take from the workspace. */
  readonly projectLibrary: Records<StoredProjectItem>;
  /** Who may use the hub's tools for this workspace from outside. */
  readonly mcpConnections: Records<StoredMcpConnection>;
  /** What the hub's tools were used to ask the user. */
  readonly userQuestions: Records<StoredUserQuestion>;
  readonly agentSettings: Records<StoredAgentSettings>;
  readonly toolUsage: Records<StoredToolUsageRecord>;
  readonly calendars: Records<StoredCalendar>;
  readonly calendarEvents: Records<StoredCalendarEvent>;
  readonly secrets: SecretStore;
  readonly audit: AuditLog;
  /** Either everything `work` changes is kept or, when it throws, nothing. */
  atomically<Value>(work: () => Value): Value;
}

export interface WorkspaceContexts {
  /** Makes the storage of a new workspace. */
  create(workspaceId: string): WorkspaceContext;
  /** Never makes storage. Throws `WorkspaceDamaged` when it is missing or can't be opened. */
  open(workspaceId: string): WorkspaceContext;
}

export class WorkspaceDamaged extends Error {
  constructor(workspaceId: string, cause: unknown) {
    super(`The database of workspace ${workspaceId} is missing or damaged`, { cause });
  }
}
