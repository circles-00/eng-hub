import type { Connection } from '@eng/contracts';
import { newId } from '../new-id';
import type { StoredConnection, WorkspaceContext } from '../ports/workspace-context';
import { done, type Result, refused } from '../result';

export function listConnections({ connections, secrets }: WorkspaceContext): Connection[] {
  return connections.list().map((connection) => ({
    ...connection,
    status: secrets.read(connection.id).ok ? 'not_checked' : 'unreadable',
  }));
}

export function saveConnection(
  workspace: WorkspaceContext,
  { token, service, label }: Omit<StoredConnection, 'id'> & { token: string },
): Result<Connection> {
  if (label.includes(token)) return labelRepeatsToken();
  const connection: StoredConnection = { id: newId(), service, label };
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
  workspace.atomically(() => {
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
