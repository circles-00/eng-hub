import type { AuditEntry } from '@eng/contracts';
import {
  type ChangeRecords,
  type Clock,
  type Records,
  type StoredConnection,
  type WorkspaceContext,
  type WorkspaceContexts,
  WorkspaceDamaged,
} from '@eng/core';

export function createFakeRecords<Item extends { id: string }>(
  items = new Map<string, Item>(),
): Records<Item> {
  // Copies, because a database gives those too.
  return {
    list: () => structuredClone([...items.values()]),
    find: (id) => structuredClone(items.get(id)),
    save: (item) => void items.set(item.id, structuredClone(item)),
    remove: (id) => void items.delete(id),
  };
}

export function createFakeWorkspaceContexts(clock: Clock): WorkspaceContexts {
  const contexts = new Map<string, WorkspaceContext>();
  return {
    create(workspaceId) {
      if (contexts.has(workspaceId)) throw new Error('This workspace already exists');
      const context = createFakeWorkspaceContext(workspaceId, clock);
      contexts.set(workspaceId, context);
      return context;
    },
    open(workspaceId) {
      const context = contexts.get(workspaceId);
      if (!context) throw new WorkspaceDamaged(workspaceId, 'it was never made');
      return context;
    },
  };
}

function createFakeWorkspaceContext(id: string, clock: Clock): WorkspaceContext {
  let connections = new Map<string, StoredConnection>();
  let secrets = new Map<string, string>();
  let entries: AuditEntry[] = [];
  const maps: Map<string, unknown>[] = [];

  function records<Item extends { id: string }>(): Records<Item> {
    const items = new Map<string, Item>();
    maps.push(items);
    return createFakeRecords(items);
  }

  function changeRecords<Item extends { id: string; changeId: string }>(): ChangeRecords<Item> {
    const all = records<Item>();
    return {
      ...all,
      listFor: (changeId) => all.list().filter((item) => item.changeId === changeId),
    };
  }

  return {
    id,
    connections: {
      list: () => [...connections.values()],
      find: (id) => connections.get(id),
      add: (connection) => void connections.set(connection.id, connection),
      saveCheck(id, lastCheck) {
        const connection = connections.get(id);
        if (connection) connections.set(id, { ...connection, lastCheck });
      },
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
    machines: records(),
    agents: records(),
    prompts: records(),
    library: records(),
    sharedItemsOn: records(),
    projectLibrary: records(),
    mcpConnections: records(),
    userQuestions: records(),
    projects: records(),
    changes: records(),
    changeLists: records(),
    details: changeRecords(),
    diffs: changeRecords(),
    remarks: changeRecords(),
    viewedFiles: changeRecords(),
    submissions: changeRecords(),
    aiReviews: changeRecords(),
    followUps: changeRecords(),
    reviewSettings: records(),
    agentSettings: records(),
    toolUsage: records(),
    calendars: records(),
    calendarEvents: records(),
    timeEntries: records(),
    removedTimeEntries: records(),
    dayNotes: records(),
    redmineSettings: records(),
    redmineLinks: records(),
    atomically(work) {
      const before = {
        connections: new Map(connections),
        secrets: new Map(secrets),
        entries: [...entries],
      };
      const copies = maps.map((map) => new Map(map));
      try {
        return work();
      } catch (error) {
        ({ connections, secrets, entries } = before);
        for (const [index, map] of maps.entries()) {
          map.clear();
          for (const [id, item] of copies[index] ?? []) map.set(id, item);
        }
        throw error;
      }
    },
  };
}
