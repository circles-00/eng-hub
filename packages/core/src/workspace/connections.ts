import type { Connection } from '@eng/contracts';
import { newId } from '../new-id';
import type { StoredConnection, WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';
import { hasUnsent, removeChange } from '../reviews/change-state';

export function listConnections({ connections, secrets }: WorkspaceContext): Connection[] {
  return connections.list().map((connection) => ({
    ...connection,
    status: secrets.read(connection.id).ok ? 'not_checked' : 'unreadable',
  }));
}

export function saveConnection(
  workspace: WorkspaceContext,
  {
    token,
    service,
    label,
    address,
  }: Omit<StoredConnection, 'id' | 'address'> & { token: string; address?: string | undefined },
): Result<Connection> {
  if (address && service !== 'gitlab') {
    return refused('invalid', 'Only a self-hosted GitLab has an address of its own.');
  }
  if (label.includes(token)) return labelRepeatsToken();
  const connection: StoredConnection = {
    id: newId(),
    service,
    label,
    address: address ?? null,
  };
  workspace.atomically(() => {
    workspace.connections.add(connection);
    workspace.secrets.save(connection.id, token);
    workspace.audit.record('connection_saved', label);
  });
  return done({ ...connection, status: 'not_checked' });
}

export function replaceToken(
  workspace: WorkspaceContext,
  id: string,
  token: string,
): Result<Connection> {
  const connection = workspace.connections.find(id);
  if (!connection) return noSuchConnection();
  if (connection.label.includes(token)) return labelRepeatsToken();
  workspace.atomically(() => {
    workspace.secrets.save(id, token);
    workspace.audit.record('connection_replaced', connection.label);
  });
  return done({ ...connection, status: 'not_checked' });
}

export function removeConnection(workspace: WorkspaceContext, id: string): Result<{ done: true }> {
  const connection = workspace.connections.find(id);
  if (!connection) return noSuchConnection();
  if (workspace.projects.list().some(({ connectionId }) => connectionId === id)) {
    return refused('conflict', 'Projects use this connection. Remove them first.');
  }
  const changes = workspace.changes.list().filter(({ connectionId }) => connectionId === id);
  if (changes.some(({ id: changeId }) => hasUnsent(workspace, changeId))) {
    return refused('conflict', 'Reviews from this connection have comments that are not posted.');
  }
  workspace.atomically(() => {
    for (const change of changes) removeChange(workspace, change.id);
    workspace.changeLists.remove(id);
    workspace.connections.remove(id);
    workspace.secrets.remove(id);
    workspace.audit.record('connection_removed', connection.label);
  });
  return done({ done: true });
}

// Labels are shown and logged, so a token pasted into the wrong box must not become one.
function labelRepeatsToken() {
  return refused('invalid', 'The label contains the token. Choose another label.');
}

function noSuchConnection() {
  return refused('not_found', 'This connection does not exist in this workspace.');
}
