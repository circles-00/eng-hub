import type { AuditEntry } from '@eng/contracts';
import type { Clock, StoredConnection, WorkspaceContext, WorkspaceContexts } from '@eng/core';

export function createFakeWorkspaceContexts(clock: Clock): WorkspaceContexts {
  const contexts = new Map<string, WorkspaceContext>();
  return {
    open(workspaceId) {
      const context = contexts.get(workspaceId) ?? createFakeWorkspaceContext(clock);
      contexts.set(workspaceId, context);
      return context;
    },
  };
}

function createFakeWorkspaceContext(clock: Clock): WorkspaceContext {
  let connections = new Map<string, StoredConnection>();
  let secrets = new Map<string, string>();
  let entries: AuditEntry[] = [];

  return {
    connections: {
      list: () => [...connections.values()],
      find: (id) => connections.get(id),
      add: (connection) => void connections.set(connection.id, connection),
      remove: (id) => void connections.delete(id),
    },
    secrets: {
      save: (id, secret) => void secrets.set(id, secret),
      read(id) {
        const secret = secrets.get(id);
        return secret === undefined ? { ok: false, reason: 'missing' } : { ok: true, secret };
      },
      remove: (id) => void secrets.delete(id),
    },
    audit: {
      record(action, subject) {
        const id = String(entries.length + 1);
        entries.push({ id, at: clock.now().toISOString(), action, subject });
      },
      page({ before, size }) {
        const newestFirst = entries
          .filter(({ id }) => before === undefined || Number(id) < Number(before))
          .reverse();
        const page = newestFirst.slice(0, size);
        return {
          entries: page,
          older: newestFirst.length > size ? (page.at(-1)?.id ?? null) : null,
        };
      },
    },
    atomically(work) {
      const before = {
        connections: new Map(connections),
        secrets: new Map(secrets),
        entries: [...entries],
      };
      try {
        return work();
      } catch (error) {
        ({ connections, secrets, entries } = before);
        throw error;
      }
    },
  };
}
