import type {
  LoginStore,
  PasskeyRepository,
  PasswordRepository,
  RunningTimerPointer,
  RunningTimerRepository,
  SessionRepository,
  StoredPasskey,
  StoredSession,
  StoredWorkspace,
  WorkspaceRepository,
} from '@eng/core';
import { createFakeRecords } from './workspace-contexts';

export function createFakeWorkspaces(): WorkspaceRepository {
  const rows = new Map<string, StoredWorkspace>();
  return {
    list: () => [...rows.values()],
    find: (id) => rows.get(id),
    add: (workspace) => void rows.set(workspace.id, workspace),
    update: (workspace) => void rows.set(workspace.id, workspace),
  };
}

export function createFakePasswords(): PasswordRepository {
  let saved: string | undefined;
  return {
    read: () => saved,
    saveFirst(hash) {
      if (saved !== undefined) return false;
      saved = hash;
      return true;
    },
    replace(hash) {
      saved = hash;
    },
  };
}

export function createFakeSessions(): SessionRepository {
  const rows = new Map<string, StoredSession>();
  return {
    list: () => [...rows.values()].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt)),
    findByTokenHash: (tokenHash) => [...rows.values()].find((row) => row.tokenHash === tokenHash),
    add: (session) => void rows.set(session.id, session),
    markSeen(id, at) {
      const session = rows.get(id);
      if (session) rows.set(id, { ...session, lastSeenAt: at });
    },
    remove: (id) => rows.delete(id),
    removeExpired(now) {
      for (const { id, expiresAt } of [...rows.values()]) if (expiresAt <= now) rows.delete(id);
    },
  };
}

export function createFakePasskeys(): PasskeyRepository {
  const rows = new Map<string, StoredPasskey>();
  return {
    list: () => [...rows.values()],
    find: (id) => rows.get(id),
    add: (passkey) => void rows.set(passkey.id, passkey),
    markUsed(id, { counter, at }) {
      const passkey = rows.get(id);
      if (passkey) rows.set(id, { ...passkey, counter, lastUsedAt: at });
    },
    remove: (id) => rows.delete(id),
  };
}

/** Its `atomically` undoes nothing. No code here throws inside it. */
export function createFakeLoginStore(): LoginStore {
  return {
    passwords: createFakePasswords(),
    sessions: createFakeSessions(),
    passkeys: createFakePasskeys(),
    atomically: (work) => work(),
  };
}

export function createFakeRunningTimer(): RunningTimerRepository {
  let pointer: RunningTimerPointer | undefined;
  return {
    read: () => (pointer ? { ...pointer } : undefined),
    set: (next) => {
      pointer = { ...next };
    },
    clear: () => {
      pointer = undefined;
    },
    owedStops: createFakeRecords(),
  };
}
